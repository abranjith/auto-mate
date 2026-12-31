/**
 * Where a person stands in the guided first run (FEAT-116).
 *
 * Every answer is derived: a step counts as done only while what it stands for
 * is still true. The events live in `app_meta`; no key, no part of one, and no
 * digest of one is ever written there.
 */

import {
  AgentAuthUnavailableError, SETUP_STEPS, findSample,
  type SetupEvent, type SetupState, type SetupStepId,
} from '@automate/core';
import type { Logger } from 'pino';
import type { AgentConfigStore } from '../agent/config/agent-config-store';
import type { ProviderConnection } from '../agent/provider-connection';
import type { AppMetaRepository } from '../db/repositories/app-meta-repository';
import type { ExecutionRepository } from '../db/repositories/execution-repository';
import type { TaskRepository } from '../db/repositories/task-repository';

const KEYS = {
  startedAt: 'setup.started_at',
  providerConfirmed: 'setup.provider_confirmed',
  disclosureSeenAt: 'setup.disclosure_seen_at',
  sampleTaskId: 'setup.sample_task_id',
  sampleDoneAt: 'setup.sample_done_at',
  finishedAt: 'setup.finished_at',
  dismissedAt: 'setup.dismissed_at',
} as const;
type SetupKey = (typeof KEYS)[keyof typeof KEYS];

/** Dependencies for {@link SetupService}. */
export interface SetupServiceDependencies {
  readonly meta: Pick<AppMetaRepository, 'get' | 'set'>;
  readonly configStore: Pick<AgentConfigStore, 'load'>;
  readonly connection: Pick<ProviderConnection, 'credentialSource'>;
  readonly tasks: Pick<TaskRepository, 'getById' | 'hasAny'>;
  readonly executions: Pick<ExecutionRepository, 'getById' | 'listByTask'>;
  readonly logger: Pick<Logger, 'info' | 'warn'>;
  readonly now?: () => Date;
}

/** Derives the setup steps and records what a person did. */
export class SetupService {
  constructor(private readonly deps: SetupServiceDependencies) {}

  /** The steps, the one to show, and whether the start page should open setup. @returns The current state. @example (await setup.state()).currentStep */
  async state(): Promise<SetupState> {
    const done: Record<SetupStepId, boolean> = {
      connect: await this.isConnected(),
      what_is_sent: this.time(KEYS.disclosureSeenAt),
      sample: this.time(KEYS.sampleDoneAt),
    };
    const finished = this.time(KEYS.finishedAt);
    const began = this.time(KEYS.startedAt) || !this.deps.tasks.hasAny();
    return {
      steps: SETUP_STEPS.map((id) => ({ id, done: done[id] })),
      currentStep: SETUP_STEPS.find((id) => !done[id]) ?? null,
      showOnOpen: !finished && !this.time(KEYS.dismissedAt) && began,
      finished,
      sampleTask: this.sampleTask(),
    };
  }

  /** Record one event. Repeating it keeps the first time. @param event What the person did. @returns The state after it. @throws AgentAuthUnavailableError when confirming a provider that has no sign-in. @example await setup.record('disclosure_seen') */
  async record(event: SetupEvent): Promise<SetupState> {
    switch (event) {
      // Someone who opens setup later, with tasks already made, must not be sent back here.
      case 'started': if (!this.deps.tasks.hasAny()) this.markOnce(KEYS.startedAt); break;
      case 'provider_confirmed': await this.confirmCurrentProvider(); break;
      case 'disclosure_seen': this.markOnce(KEYS.disclosureSeenAt); break;
      case 'dismissed': this.markOnce(KEYS.dismissedAt); break;
      case 'finished': this.markOnce(KEYS.finishedAt); break;
    }
    this.deps.logger.info({ event }, 'setup event recorded');
    return this.finishWhenDone();
  }

  /** Remember that a provider was checked and works. Never throws: a check must not fail over this. @param provider Provider key. @example setup.confirmProvider(check.provider) */
  confirmProvider(provider: string): void {
    this.attempt('the confirmed AI service', () => {
      if (this.confirmedProvider() === provider) return;
      this.deps.meta.set(KEYS.providerConfirmed, JSON.stringify({ provider, at: this.now() }));
    });
  }

  /** Remember the task started from a sample. An unknown sample is ignored; a failure never fails the task. @param sampleId The id the page sent. @param taskId The new task. @example setup.recordSample('potholes', task.id) */
  recordSample(sampleId: string, taskId: number): void {
    if (!findSample(sampleId)) return;
    this.attempt('the sample task', () => this.deps.meta.set(KEYS.sampleTaskId, String(taskId)));
  }

  /** Complete the sample step when the accepted run belongs to the sample task. @param executionId The accepted run. @example setup.onAccepted(executionId) */
  onAccepted(executionId: number): void {
    const taskId = this.deps.executions.getById(executionId)?.taskId;
    if (taskId === undefined || taskId !== this.sampleTaskId()) return;
    this.markOnce(KEYS.sampleDoneAt);
    void this.finishWhenDone().catch(() => this.deps.logger.warn('setup could not be marked as finished'));
  }

  private now(): string { return (this.deps.now ?? (() => new Date()))().toISOString(); }

  private async finishWhenDone(): Promise<SetupState> {
    const state = await this.state();
    if (state.currentStep !== null || state.finished) return state;
    this.markOnce(KEYS.finishedAt);
    return this.state();
  }

  /** Step 1: the provider in use was confirmed, and Pi still has a sign-in for it. */
  private async isConnected(): Promise<boolean> {
    try {
      const config = this.deps.configStore.load();
      if (!config || this.confirmedProvider() !== config.provider) return false;
      return await this.deps.connection.credentialSource(config.provider, config.auth) !== 'unavailable';
    } catch {
      this.deps.logger.warn('the sign-in could not be read for setup');
      return false;
    }
  }

  private async confirmCurrentProvider(): Promise<void> {
    const config = this.deps.configStore.load();
    if (!config || await this.deps.connection.credentialSource(config.provider, config.auth) === 'unavailable') throw new AgentAuthUnavailableError();
    this.confirmProvider(config.provider);
  }

  private confirmedProvider(): string | null {
    return this.parsed(KEYS.providerConfirmed, (text) => {
      const value: unknown = JSON.parse(text);
      return typeof value === 'object' && value !== null && 'provider' in value && typeof value.provider === 'string' ? value.provider : null;
    });
  }

  private sampleTaskId(): number | null {
    return this.parsed(KEYS.sampleTaskId, (text) => (/^[1-9]\d*$/.test(text) ? Number(text) : null));
  }

  private sampleTask(): SetupState['sampleTask'] {
    const taskId = this.sampleTaskId();
    if (taskId === null || !this.deps.tasks.getById(taskId)) return null;
    const latest = this.deps.executions.listByTask(taskId).reduce<{ id: number; status: string } | null>((best, row) => (best === null || row.id > best.id ? row : best), null);
    return { taskId, executionId: latest?.id ?? null, status: latest?.status ?? null };
  }

  /** Whether a time was recorded under a key. */
  private time(key: SetupKey): boolean {
    return this.parsed(key, (text) => (Number.isNaN(Date.parse(text)) ? null : text)) !== null;
  }

  /** Read one value. One that makes no sense counts as absent, and only its key is logged. */
  private parsed<T>(key: SetupKey, read: (text: string) => T | null): T | null {
    const text = this.deps.meta.get(key);
    if (text === undefined) return null;
    let value: T | null = null;
    try { value = read(text); } catch { /* reported below like any other unreadable value */ }
    if (value === null) this.deps.logger.warn({ key }, 'a setup value could not be read');
    return value;
  }

  private markOnce(key: SetupKey): void { if (!this.time(key)) this.deps.meta.set(key, this.now()); }

  private attempt(what: string, work: () => void): void {
    try { work(); }
    catch { this.deps.logger.warn(`${what} could not be recorded`); }
  }
}
