// FEAT-123 TASK-008/009: the libraries a task added follow its code through every later step.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LibraryCheckUnavailableError } from '@automate/core';
import { LibrarySetRepository } from '../../db/repositories/library-set-repository';
import { prepareSavedLibraries } from '../../libraries/index';
import type { FakePythonRunner } from '../../execution/testing/fake-python-runner';
import type { VerificationHarness } from '../support/verification-harness';
import { acceptedHarness, reuseServices, rows, runSavedToCompletion, seedRuntime, stageSimilar } from '../support/reuse-harness';

/** A settled question about a library, as the clarification table holds it. */
const libraryBatch = { id: 99, source: 'agent', status: 'answered', questions: [{ id: 99, findingKey: 'library:1:new:yfinance', promptText: 'The AI wants to add yfinance', options: JSON.stringify([{ value: 'add', label: 'Add it' }, { value: 'skip', label: "Don't add it" }]), answer: 'add', answerSource: 'user', proposedDefault: 'skip' }] };

const harnesses: VerificationHarness[] = [];
afterEach(async () => { await Promise.all(harnesses.splice(0).map((harness) => harness.dispose())); });
async function accepted() {
  const h = await acceptedHarness({ libraries: ['yfinance'] });
  harnesses.push(h);
  return { h, s: reuseServices(h), setId: h.repos.versions.findFinal(h.execution.id)!.librarySetId! };
}

describe('added libraries after generation', () => {
  it('uses the same environment for the tests, the checks, and the run, and names the library at approval', async () => {
    const { h, setId } = await accepted();
    expect(setId).toBeGreaterThan(0);
    expect((h.runner as FakePythonRunner).requests.map(({ librarySetId }) => librarySetId)).toEqual([setId, setId, setId]);
    expect(new Set(h.probe.sets)).toEqual(new Set([setId]));
    expect(h.intents.buildRunIntent(h.execution.id).intent.libraries).toEqual({ requested: [{ name: 'yfinance', version: '1.0.0' }], others: 0 });
  });

  it('is saved, started, replayed, and restored with its libraries', async () => {
    const { h, s, setId } = await accepted();
    const { template } = s.save.save(h.execution.id, { name: 'Prices' });
    const revision = s.templates.getCurrentRevision(template.id)!;
    expect(revision.librarySetId).toBe(setId);
    expect(s.compatibility.startOf(revision)).toMatchObject({ ready: false, reason: 'runtime_unknown', libraries: { requested: [{ name: 'yfinance' }] } });
    seedRuntime(s, revision);
    expect(s.compatibility.startOf(revision)).toMatchObject({ ready: false, reason: 'runtime_unknown' });
    seedRuntime(s, revision, false, setId);
    expect(s.compatibility.startOf(revision)).toMatchObject({ ready: true });

    const upload = await stageSimilar(h);
    const started = await runSavedToCompletion(h, s, template.id, upload.id);
    expect(h.repos.versions.findFinal(started.execution.id)?.librarySetId).toBe(setId);
    expect(h.repos.clarifications.listByExecution(started.execution.id)).toEqual([]);
    const replay = s.runs.replay(started.execution.id);
    await h.settledPhases(replay.id);
    expect(h.repos.versions.findFinal(replay.id)?.librarySetId).toBe(setId);
    expect((h.runner as FakePythonRunner).requests.every(({ librarySetId }) => librarySetId === setId)).toBe(true);
  });

  it('does not keep the library question as a rule or a note of the saved task', async () => {
    const { h, s } = await accepted();
    const batch = h.repos.clarifications.listByExecution(h.execution.id);
    vi.spyOn(h.repos.clarifications, 'listByExecution').mockReturnValue([...batch, { ...libraryBatch, executionId: h.execution.id }] as never);
    const { revision } = s.save.save(h.execution.id, { name: 'Prices' });
    const contract = JSON.parse(revision.inputContract) as { rules: unknown[]; notes: unknown[] };
    expect(JSON.stringify(contract)).not.toContain('yfinance');
  });
});

describe('keeping a saved task with libraries working (TASK-009)', () => {
  const MALICIOUS = [{ name: 'yfinance', problems: [{ id: 'MAL-1', severity: 'critical' as const, malicious: true, fixed: false }] }];
  const signal = expect.any(AbortSignal) as AbortSignal;
  /** A saved task, a file that fits it, and a provisioner whose environment is missing until it is built. */
  async function missing(build: () => Promise<void> = async () => undefined) {
    const h = await acceptedHarness({ libraries: ['yfinance'] });
    harnesses.push(h);
    const ready = { now: false };
    const ensureRuntime = vi.fn(async () => { await build(); ready.now = true; return {} as never; });
    const sets = new LibrarySetRepository(h.store.connection);
    const s = reuseServices(h, { prepareLibraries: prepareSavedLibraries({ sets, provisioner: { ensureRuntime, getReadiness: () => ({ ready: ready.now }) as never }, publish: h.publish }) });
    const setId = h.repos.versions.findFinal(h.execution.id)!.librarySetId!;
    const { template, revision } = s.save.save(h.execution.id, { name: 'Prices' });
    seedRuntime(s, revision, false, setId);
    const start = async () => {
      const upload = await stageSimilar(h);
      const checked = s.compatibility.checkStaged(template.id, { uploadIds: [upload.id], timeZone: 'UTC' });
      return s.runs.start(template.id, { uploadIds: [upload.id], compatibilityDigest: checked.digest, asOf: checked.asOf, timeZone: 'UTC' }).execution.id;
    };
    const steps = (id: number) => h.repos.events.listAfter(id, 0, 500).events.flatMap((event) => event.type === 'library_step' ? [{ step: event.step, libraries: event.libraries, reason: event.reason }] : []);
    return { h, s, sets, setId, template, start, steps, ensureRuntime };
  }

  it('builds a missing environment before the run, shows that, and asks nothing', async () => {
    const { h, start, steps, ensureRuntime, setId } = await missing();
    const id = await start();
    await h.settledPhases(id);
    expect(h.repos.executions.getById(id)!.status).toBe('awaiting_review');
    expect(ensureRuntime.mock.calls).toEqual([['script', signal, setId]]);
    expect(steps(id)).toEqual([{ step: 'adding', libraries: ['yfinance'], reason: null }, { step: 'added', libraries: ['yfinance'], reason: null }]);
    const again = await start();
    await h.settledPhases(again);
    expect(steps(again)).toEqual([]);
    expect(ensureRuntime).toHaveBeenCalledTimes(1);
  });

  it('ends the run with the service that did not answer', async () => {
    const { h, start, steps } = await missing(async () => { throw new LibraryCheckUnavailableError('PyPI'); });
    const id = await start();
    await h.settledPhases(id);
    expect(h.repos.executions.getById(id)).toMatchObject({ status: 'failed', errorCode: 'LIBRARY_CHECK_UNAVAILABLE', errorMessage: expect.stringContaining('PyPI') as string });
    expect(steps(id).at(-1)).toMatchObject({ step: 'failed', reason: expect.stringContaining('PyPI') as string });
  });

  it('does not stop a run when a report arrives, and holds the next start and a repeat', async () => {
    let arrive: () => void = () => undefined;
    const { h, s, sets, setId, start, template } = await missing(async () => { arrive(); });
    arrive = () => sets.saveReports(setId, MALICIOUS, new Date('2027-01-01T12:00:00Z'));
    const running = await start();
    await h.settledPhases(running);
    h.review.review(running, { verdict: 'accepted' });
    expect(h.repos.executions.getById(running)!.status).toBe('completed');
    const tasks = rows(h, 'task');
    await expect(start()).rejects.toMatchObject({ code: 'LIBRARY_REPORTED', library: 'yfinance' });
    expect(() => s.runs.replay(running)).toThrow(expect.objectContaining({ code: 'LIBRARY_REPORTED' }));
    expect(rows(h, 'task')).toBe(tasks);
    expect(s.compatibility.noticeOf(s.templates.getCurrentRevision(template.id)!.librarySetId)).toEqual({ reported: 'yfinance', notes: [], checkedAt: '2027-01-01T12:00:00.000Z' });
  });

  it('starts as usual with a problem that is not malicious', async () => {
    const { h, s, sets, setId, start } = await missing();
    sets.saveReports(setId, [{ name: 'yfinance', problems: [{ id: 'GHSA-1', severity: 'high', malicious: false, fixed: true }] }], new Date());
    const id = await start();
    await h.settledPhases(id);
    expect(h.repos.executions.getById(id)!.status).toBe('awaiting_review');
    expect(s.compatibility.noticeOf(setId)!.notes).toHaveLength(1);
  });
});
