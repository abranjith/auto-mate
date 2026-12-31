import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentAuthUnavailableError, DEFAULT_AGENT_CONFIG, SetupStateSchema, type AgentConfig } from '@automate/core';
import { Value } from '@sinclair/typebox/value';
import { ScriptedConnection } from '../../agent/testing/scripted-connection';
import { AppMetaRepository } from '../../db/repositories/app-meta-repository';
import { ExecutionRepository } from '../../db/repositories/execution-repository';
import { TaskRepository } from '../../db/repositories/task-repository';
import { SetupService } from '../../setup/setup-service';
import { createTempStore, type TempStore } from '../support/ingestion-fixtures';
import { capturingLogger } from '../support/history-app';

const stores: TempStore[] = [];
afterEach(() => { stores.splice(0).forEach((store) => store.dispose()); });
const CONFIG: AgentConfig = { ...DEFAULT_AGENT_CONFIG, provider: 'acme', model: 'acme-small' };

/** A service over a real database, with a clock that moves one minute at each reading. */
function fixture() {
  const store = createTempStore('automate-setup-'); stores.push(store);
  const meta = new AppMetaRepository(store.connection);
  const tasks = new TaskRepository(store.connection); const executions = new ExecutionRepository(store.connection);
  const connection = new ScriptedConnection();
  const selected: { config: AgentConfig | null } = { config: CONFIG };
  const { logger, lines } = capturingLogger();
  let minute = 0;
  const now = () => new Date(Date.UTC(2026, 0, 1, 0, minute++));
  const create = () => new SetupService({ meta, configStore: { load: () => selected.config }, connection, tasks, executions, logger, now });
  const addTask = () => tasks.createNamedWithExecution('Task', 'Do it', { date: '2026-01-01', timeZone: 'UTC' } as never, () => undefined);
  const done = async (service: SetupService) => (await service.state()).steps.filter((step) => step.done).map(({ id }) => id);
  return { meta, tasks, executions, connection, selected, lines, create, addTask, done, setup: create() };
}

describe('SetupService', () => {
  it('starts at the first step on an empty installation, and says so in the contract shape', async () => {
    const { setup } = fixture();
    const state = await setup.state();
    expect(Value.Check(SetupStateSchema, state)).toBe(true);
    expect(state).toEqual({
      steps: [{ id: 'connect', done: false }, { id: 'what_is_sent', done: false }, { id: 'sample', done: false }],
      currentStep: 'connect', showOnOpen: true, finished: false, sampleTask: null,
    });
  });

  it('keeps its progress over a restart and finishes once, when every step is done', async () => {
    const f = fixture(); f.connection.saved.add('acme');
    await f.setup.record('started');
    f.setup.confirmProvider('acme');
    expect((await f.setup.record('disclosure_seen')).currentStep).toBe('sample');
    const restarted = f.create();
    expect((await restarted.state()).currentStep).toBe('sample');
    const { task, execution } = f.addTask();
    restarted.recordSample('potholes', task.id);
    restarted.onAccepted(execution.id);
    await vi.waitFor(async () => { expect(await restarted.state()).toMatchObject({ currentStep: null, finished: true, showOnOpen: false }); });
    const finishedAt = f.meta.get('setup.finished_at');
    await restarted.record('finished');
    expect(f.meta.get('setup.finished_at')).toBe(finishedAt);
  });

  it('keeps the first time of a repeated event', async () => {
    const f = fixture();
    for (const event of ['started', 'disclosure_seen', 'dismissed'] as const) {
      await f.setup.record(event);
      const first = f.meta.get(`setup.${event}_at`);
      await f.setup.record(event);
      expect(first).toBeDefined();
      expect(f.meta.get(`setup.${event}_at`)).toBe(first);
    }
  });

  it('opens by itself only until it is skipped or finished', async () => {
    const skipped = fixture();
    expect((await skipped.setup.record('dismissed')).showOnOpen).toBe(false);
    const finished = fixture();
    expect(await finished.setup.record('finished')).toMatchObject({ showOnOpen: false, finished: true, currentStep: 'connect' });
  });

  it('never opens by itself on an installation that already had tasks, even after setup was opened by hand', async () => {
    const f = fixture(); f.addTask();
    expect((await f.setup.state()).showOnOpen).toBe(false);
    expect((await f.setup.record('started')).showOnOpen).toBe(false);
    expect(f.meta.get('setup.started_at')).toBeUndefined();
  });

  it('still opens after a task was made during setup', async () => {
    const f = fixture();
    await f.setup.record('started'); f.addTask();
    expect((await f.setup.state()).showOnOpen).toBe(true);
  });

  it('reopens step 1 when the sign-in is removed or the provider changes, but not when only the model does', async () => {
    const f = fixture(); f.connection.saved.add('acme'); f.connection.saved.add('other');
    await f.setup.record('provider_confirmed');
    expect(await f.done(f.setup)).toEqual(['connect']);
    f.selected.config = { ...CONFIG, model: 'acme-large' };
    expect(await f.done(f.setup)).toEqual(['connect']);
    f.selected.config = { ...CONFIG, provider: 'other' };
    expect(await f.done(f.setup)).toEqual([]);
    f.selected.config = CONFIG; f.connection.saved.delete('acme');
    expect(await f.done(f.setup)).toEqual([]);
    f.selected.config = null;
    expect(await f.done(f.setup)).toEqual([]);
  });

  it('replaces the confirmed provider when another one works', () => {
    const f = fixture();
    f.setup.confirmProvider('acme'); const first = f.meta.get('setup.provider_confirmed');
    f.setup.confirmProvider('acme'); expect(f.meta.get('setup.provider_confirmed')).toBe(first);
    f.setup.confirmProvider('other'); expect(JSON.parse(f.meta.get('setup.provider_confirmed')!)).toMatchObject({ provider: 'other' });
  });

  it.each([['nothing is selected', null], ['the provider has no sign-in', CONFIG]])('refuses to confirm when %s', async (_name, config) => {
    const f = fixture(); f.selected.config = config;
    await expect(f.setup.record('provider_confirmed')).rejects.toBeInstanceOf(AgentAuthUnavailableError);
    expect(f.meta.get('setup.provider_confirmed')).toBeUndefined();
  });

  it('counts a sign-in that cannot be read as not connected', async () => {
    const f = fixture(); f.setup.confirmProvider('acme');
    f.connection.credentialSource = () => Promise.reject(new Error('secret-path'));
    expect(await f.done(f.setup)).toEqual([]);
    expect(f.lines.join('')).not.toContain('secret-path');
  });

  it('follows the latest sample task, its newest run, and ignores an unknown sample', async () => {
    const f = fixture(); const first = f.addTask(); const second = f.addTask();
    f.setup.recordSample('nonsense', first.task.id);
    expect((await f.setup.state()).sampleTask).toBeNull();
    f.setup.recordSample('potholes', first.task.id); f.setup.recordSample('shop-sales', second.task.id);
    expect((await f.setup.state()).sampleTask).toMatchObject({ taskId: second.task.id, executionId: second.execution.id, status: second.execution.status });
    f.setup.onAccepted(first.execution.id);
    expect(await f.done(f.setup)).toEqual([]);
    f.setup.onAccepted(999);
    expect(await f.done(f.setup)).toEqual([]);
  });

  it('forgets a deleted sample task before acceptance, and stays done after it', async () => {
    const f = fixture(); const { task, execution } = f.addTask();
    f.setup.recordSample('potholes', task.id);
    const remove = () => { f.executions.getById(execution.id); (f.tasks as unknown as { connection: TempStore['connection'] }).connection.client.prepare('delete from task where id = ?').run(task.id); };
    f.setup.onAccepted(execution.id);
    remove();
    expect((await f.setup.state()).sampleTask).toBeNull();
    expect(await f.done(f.setup)).toEqual(['sample']);
    const g = fixture(); const other = g.addTask(); g.setup.recordSample('potholes', other.task.id);
    (g.tasks as unknown as { connection: TempStore['connection'] }).connection.client.prepare('delete from task').run();
    expect(await g.setup.state()).toMatchObject({ sampleTask: null, currentStep: 'connect' });
  });

  it('treats malformed values as not done, and logs only the key name', async () => {
    const f = fixture(); f.connection.saved.add('acme');
    const values = { 'setup.provider_confirmed': '{BAD-VALUE', 'setup.disclosure_seen_at': 'BAD-VALUE', 'setup.sample_done_at': '', 'setup.sample_task_id': '-1 BAD-VALUE', 'setup.finished_at': 'BAD-VALUE', 'setup.dismissed_at': 'BAD-VALUE' };
    for (const [key, value] of Object.entries(values)) f.meta.set(key, value);
    expect(await f.setup.state()).toMatchObject({ currentStep: 'connect', finished: false, showOnOpen: true, sampleTask: null });
    const log = f.lines.join('');
    for (const key of Object.keys(values)) expect(log).toContain(key);
    expect(log).not.toContain('BAD-VALUE');
    f.meta.set('setup.provider_confirmed', '{"provider":7}');
    expect(await f.done(f.setup)).toEqual([]);
  });

  it('does not fail a check or a task when a value cannot be written', () => {
    const f = fixture();
    const broken = new SetupService({ meta: { get: () => undefined, set: () => { throw new Error('locked'); } }, configStore: { load: () => CONFIG }, connection: f.connection, tasks: f.tasks, executions: f.executions, logger: { info: vi.fn(), warn: vi.fn() } });
    expect(() => { broken.confirmProvider('acme'); broken.recordSample('potholes', 1); }).not.toThrow();
  });
});
