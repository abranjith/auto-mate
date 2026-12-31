/**
 * The Pi-backed `ProviderConnection` (FEAT-116).
 *
 * Each call opens a runtime, asks Pi, and releases it. The person's own Pi file
 * is only ever read here: signing in and out always use Auto-Mate's own store.
 */

import { InMemoryCredentialStore } from '@earendil-works/pi-ai';
import type { ModelRuntime } from '@earendil-works/pi-coding-agent';
import type { AgentAuthSelection, AgentAuthSource, ConnectionCheckResponse, RemoveCredentialResponse } from '@automate/core';
import type { Logger } from 'pino';
import type { ProviderCatalogEntry, ProviderConnection, ProviderSelection, SignInRequest, TriedKey } from '../../provider-connection';
import { checkConnection } from './connection-check';
import { describeProviders } from './credential-probe';
import { piStartingModel, suggestModel, type ModelChoice, type StartingModelLookup } from './default-model';
import { createPiEnvironment, disposeRuntime, openPiRuntime, resolveAuthSource, type ModelRuntimeFactory, type PiEnvironment } from './environment';
import { findPersonalProviders, personalPiAuthPath } from './personal-pi-sign-in';
import { login, repeatLogin } from './pi-sign-in';

const MANAGED: AgentAuthSelection = { mode: 'managed' };

/** Construction dependencies for {@link PiConnection}. */
export interface PiConnectionOptions {
  /** Pinned Pi config root, `<dataRoot>/pi`. */
  readonly piDir: string;
  /** Auto-Mate's own credential file. */
  readonly managedAuthPath: string;
  /** Pinned custom/local model definitions. */
  readonly modelsPath: string;
  readonly sessionStagingDir: string;
  /** A stable random id for this installation, created on first use. */
  readonly getInstallationId: () => string;
  /** Logs that cleanup failed, never why in detail. */
  readonly logger: Logger;
  readonly homeDir?: string;
  readonly checkTimeoutMs?: number;
  /** Runtime factory override (tests). */
  readonly createModelRuntime?: ModelRuntimeFactory;
  /** Override for asking Pi which model it starts with (tests). */
  readonly startingModel?: StartingModelLookup;
}

/** Asks Pi about providers, checks a connection, and signs in and out of Auto-Mate's own store. */
export class PiConnection implements ProviderConnection {
  /** @param options Pinned paths, the installation id, the logger, and the test seams. @example new PiConnection({ piDir, managedAuthPath, modelsPath, sessionStagingDir, getInstallationId, logger }) */
  constructor(private readonly options: PiConnectionOptions) {}

  /** The credential file of a selection. */
  private authPath(auth: AgentAuthSelection): string {
    return auth.mode === 'managed' ? this.options.managedAuthPath : personalPiAuthPath(auth);
  }

  /** The parts of a runtime's location that do not depend on the call. */
  private location(auth: AgentAuthSelection) {
    return {
      authPath: this.authPath(auth), modelsPath: this.options.modelsPath, mode: auth.mode,
      ...(this.options.createModelRuntime !== undefined ? { createModelRuntime: this.options.createModelRuntime } : {}),
    };
  }

  /** Release a runtime, waiting for a renewed sign-in to be written. */
  private release(runtime: ModelRuntime): Promise<void> {
    return disposeRuntime(runtime, () => this.options.logger.warn('provider runtime cleanup failed'));
  }

  /** Open the full pinned environment, which asking Pi for its starting model needs. */
  private environment(auth: AgentAuthSelection, credentials?: InMemoryCredentialStore): Promise<PiEnvironment> {
    const { authPath, modelsPath, createModelRuntime } = this.location(auth);
    return createPiEnvironment({ authPath, modelsPath, ...(createModelRuntime ? { createModelRuntime } : {}), piDir: this.options.piDir, sessionStagingDir: this.options.sessionStagingDir, cwd: this.options.piDir, systemPrompt: '', provider: '', auth, ...(credentials ? { credentials } : {}) });
  }

  /** Ask Pi which model it starts with; a failure means there is no suggestion. */
  private async starting(environment: PiEnvironment): Promise<ModelChoice | null> {
    try { return await (this.options.startingModel ?? piStartingModel)(environment); }
    catch {
      this.options.logger.warn('the starting model could not be read');
      return null;
    }
  }

  /** Every provider that offers a model. @param auth Whose sign-in to report. @param current The saved provider and model. @returns Entries, those with a credential first; empty when Pi cannot be read. @example await connection.catalog({ mode: 'managed' }, null) */
  async catalog(auth: AgentAuthSelection, current: ModelChoice | null): Promise<readonly ProviderCatalogEntry[]> {
    let environment: PiEnvironment;
    try { environment = await this.environment(auth); }
    catch {
      this.options.logger.warn('the provider list could not be read');
      return [];
    }
    try {
      const plain = describeProviders(environment.modelRuntime, auth.mode, current, null);
      // The lookup is only worth its cost when a provider with a credential still has no suggestion.
      const entries = plain.some((entry) => entry.credentialAvailable && entry.suggestedModel === null) ? describeProviders(environment.modelRuntime, auth.mode, current, await this.starting(environment)) : plain;
      return await this.markEnvironment(auth, entries);
    } finally { await this.release(environment.modelRuntime); }
  }

  /** Mark the saved sign-ins that an environment variable covers too, because Pi reports only the one in use. */
  private async markEnvironment(auth: AgentAuthSelection, entries: readonly ProviderCatalogEntry[]): Promise<readonly ProviderCatalogEntry[]> {
    if (!entries.some(({ credentialSource }) => credentialSource === auth.mode)) return entries;
    try {
      const runtime = await openPiRuntime({ ...this.location(auth), credentials: new InMemoryCredentialStore() });
      try {
        return entries.map((entry) => (entry.credentialSource === auth.mode && resolveAuthSource(runtime, entry.id, auth.mode) === 'environment' ? { ...entry, alsoInEnvironment: true } : entry));
      } finally { await this.release(runtime); }
    } catch {
      this.options.logger.warn('the environment could not be checked for a second sign-in');
      return entries;
    }
  }

  /** Providers the person signed in to with Pi. @param auth The saved selection, which may name a file. @returns Ids with Pi's names; providers Pi does not know are left out. @example await connection.findPersonalSignIn({ mode: 'personal-pi' }) */
  async findPersonalSignIn(auth: AgentAuthSelection): Promise<readonly { readonly id: string; readonly label: string }[]> {
    const ids = findPersonalProviders(personalPiAuthPath(auth));
    if (ids.length === 0) return [];
    // Names come from a runtime that holds no credentials, so no stored key is resolved.
    const runtime = await openPiRuntime({ ...this.location(auth), credentials: new InMemoryCredentialStore() });
    try { return describeProviders(runtime, auth.mode, null, null).filter(({ id }) => ids.includes(id)).map(({ id, label }) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label, 'en')); }
    finally { await this.release(runtime); }
  }

  /** The provider and model Pi would start with. @returns The choice, or null when no credential is found. @example await connection.startingChoice() */
  async startingChoice(): Promise<ModelChoice | null> {
    const environment = await this.environment(MANAGED);
    try {
      const starting = await this.starting(environment);
      return starting && resolveAuthSource(environment.modelRuntime, starting.provider, 'managed') !== 'unavailable' ? starting : null;
    } finally { await this.release(environment.modelRuntime); }
  }

  /** Where one provider's credential comes from. @param provider Provider key. @param auth Whose sign-in to look at. @returns The source, or `unavailable`. @example await connection.credentialSource(provider, auth) */
  async credentialSource(provider: string, auth: AgentAuthSelection): Promise<AgentAuthSource | 'unavailable'> {
    const runtime = await openPiRuntime(this.location(auth));
    try { return resolveAuthSource(runtime, provider, auth.mode); }
    finally { await this.release(runtime); }
  }

  /** The settings every check shares. */
  private checkDefaults() {
    return {
      ...(this.options.homeDir !== undefined ? { homeDir: this.options.homeDir } : {}),
      ...(this.options.checkTimeoutMs !== undefined ? { timeoutMs: this.options.checkTimeoutMs } : {}),
    };
  }

  /** Send one very short message. @param selection What to check. @param signal The caller's cancellation. @returns The status. @example (await connection.check(selection)).status */
  check(selection: ProviderSelection, signal?: AbortSignal): Promise<ConnectionCheckResponse> {
    return checkConnection({ ...this.location(selection.auth), ...this.checkDefaults(), provider: selection.provider, model: selection.model, ...(signal ? { signal } : {}) });
  }

  /** Ask for a key and hold it in memory. @param request The provider and how to ask. @returns A handle that checks and saves it. @example const key = await connection.tryKey(request); */
  async tryKey(request: SignInRequest): Promise<TriedKey> {
    const { provider } = request;
    const credentials = new InMemoryCredentialStore();
    const environment = await this.environment(MANAGED, credentials);
    try {
      const answers = await login({ runtime: environment.modelRuntime, getInstallationId: this.options.getInstallationId }, request);
      const knownSecrets = answers.filter(({ type }) => type === 'secret').map(({ value }) => value);
      const known = suggestModel(environment.modelRuntime, provider, null, null);
      const suggestedModel = known ?? suggestModel(environment.modelRuntime, provider, null, await this.starting(environment));
      return {
        suggestedModel,
        check: (model, signal) => checkConnection({ ...this.location(MANAGED), ...this.checkDefaults(), credentials, knownSecrets, provider, model, signal }),
        save: async (signal) => {
          const runtime = await openPiRuntime(this.location(MANAGED));
          try { await repeatLogin({ runtime, getInstallationId: this.options.getInstallationId }, provider, answers, signal); }
          finally { await this.release(runtime); }
        },
      };
    } finally { await this.release(environment.modelRuntime); }
  }

  /** Sign in with an account; Pi saves it in Auto-Mate's own store. @param request The provider and how to ask and announce. @example await connection.signInWithAccount(request) */
  async signInWithAccount(request: SignInRequest): Promise<void> {
    const runtime = await openPiRuntime(this.location(MANAGED));
    try { await login({ runtime, getInstallationId: this.options.getInstallationId }, request); }
    finally { await this.release(runtime); }
  }

  /** Remove a sign-in from Auto-Mate's own store. @param provider Provider key. @returns Whether there was one, and what still supplies a credential. @example await connection.removeCredential(provider) */
  async removeCredential(provider: string): Promise<RemoveCredentialResponse> {
    const runtime = await openPiRuntime(this.location(MANAGED));
    try {
      const removed = (await runtime.listCredentials()).some((entry) => entry.providerId === provider);
      if (removed) await runtime.logout(provider);
      return { removed, remainingSource: resolveAuthSource(runtime, provider, 'managed') === 'environment' ? 'environment' : null };
    } finally { await this.release(runtime); }
  }
}
