import { afterEach, describe, expect, it } from 'vitest';
import { ACCESS_RULES_VERSION, parseAccess, type AccessEntry } from '@automate/core';
import type { FakePythonRunner } from '../../execution/testing/fake-python-runner';
import { FakeSafeguard } from '../../safeguard/testing/fake-safeguard';
import type { VerificationHarness } from '../support/verification-harness';
import { PRODUCING, acceptedHarness, enqueueGeneration, forgetApprovals, reuseServices, rows, runSavedToCompletion, seedRuntime, stageSimilar, type ReuseServices } from '../support/reuse-harness';

const harnesses: VerificationHarness[] = [];
afterEach(async () => { await Promise.all(harnesses.splice(0).map((h) => h.dispose())); });
async function saved(options: Parameters<typeof acceptedHarness>[0] = {}) {
  const h = await acceptedHarness(options); harnesses.push(h);
  const s = reuseServices(h);
  return { h, s, ...s.save.save(h.execution.id, { name: 'Monthly sales' }) };
}
const SITE: AccessEntry = { kind: 'website', target: 'api.example.com', actions: ['gets'], places: [{ path: 'main.py', line: 3 }] };
const REASON = { kind: 'website', target: 'api.example.com', reason: 'Gets the rates.' };
/** Options for code that uses one website. */
const USING_SITE = { safeguard: new FakeSafeguard(() => ({ access: [SITE] })), finalize: { access: [REASON] } };
/** What has been started so far, to compare with later. */
const started = (h: VerificationHarness) => ({ checkers: h.checkers.calls.length, readings: (h.safeguard as FakeSafeguard).calls.length, sessions: h.provider.sessions.length, python: (h.runner as FakePythonRunner).requests.length });
const pythonSince = (h: VerificationHarness, before: number) => (h.runner as FakePythonRunner).requests.slice(before).map(({ args }) => args[0]);
const kinds = (h: VerificationHarness, id: number) => h.repos.events.listAfter(id, 0, 500).events.map(({ type }) => type);

/** Check a new file and press **Start**. */
async function start(h: VerificationHarness, s: ReuseServices, templateId: number) {
  const upload = await stageSimilar(h);
  const checked = s.compatibility.checkStaged(templateId, { uploadIds: [upload.id], timeZone: 'UTC' });
  const request = { uploadIds: [upload.id], compatibilityDigest: checked.digest, asOf: checked.asOf, timeZone: 'UTC' };
  return { request, id: s.runs.start(templateId, request).execution.id };
}
const statusOf = (h: VerificationHarness, id: number) => h.repos.executions.getById(id)!.status;

describe('starting saved code that was approved before', () => {
  it('starts one script and nothing else: no checker, no reading, no test, and no question', async () => {
    const { h, s, template, revision } = await saved();
    const before = started(h);
    const { id } = await start(h, s, template.id);
    await h.settledPhases(id);
    expect(statusOf(h, id)).toBe('awaiting_review');
    expect(started(h)).toEqual({ ...before, python: before.python + 1 });
    expect(pythonSince(h, before.python)).toEqual(['main.py']);
    expect(h.repos.verifications.getLatest(id)).toBeUndefined();
    expect(h.repos.fixtures.listByExecution(id)).toEqual([]);
    expect(h.repos.approvals.getGranted(id)).toMatchObject({ basis: 'saved_task', verificationRunId: null, decision: 'approved', contentDigest: revision.contentDigest });
    expect(kinds(h, id)).toEqual(expect.arrayContaining(['reuse_started', 'approval_decided', 'run_finished']));
    expect(kinds(h, id)).not.toContain('verification_started');
  });

  it('says in the record when the code was approved, and can be accepted without checks', async () => {
    const { h, s, template, revision } = await saved();
    const { id } = await start(h, s, template.id);
    await h.settledPhases(id);
    const approved = s.compatibility.startOf(revision);
    const record = s.history.getRunRecord(id)!;
    expect(record.checks).toBeNull();
    expect(record.approval).toMatchObject({ acknowledgedWarnings: false, approvedEarlierAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) });
    expect(approved.access).toEqual([]);
    expect(s.history.getRunRecord(h.execution.id)!.approval!.approvedEarlierAt).toBeNull();
    h.review.review(id, { verdict: 'accepted' });
    expect(statusOf(h, id)).toBe('completed');
  });

  it('replays the same way', async () => {
    const { h, s, template } = await saved();
    const first = await runSavedToCompletion(h, s, template.id, (await stageSimilar(h)).id);
    const before = started(h);
    const replay = s.runs.replay(first.execution.id);
    await h.settledPhases(replay.id);
    expect(statusOf(h, replay.id)).toBe('awaiting_review');
    expect(started(h)).toEqual({ ...before, python: before.python + 1 });
  });

  it('starts one run for two quick clicks, on a new file and on a replay', async () => {
    const { h, s, template } = await saved();
    const { id, request } = await start(h, s, template.id);
    expect(() => s.runs.start(template.id, request)).toThrow();
    await h.settledPhases(id);
    h.review.review(id, { verdict: 'accepted' });
    const before = rows(h, 'execution');
    const replay = s.runs.replay(id);
    expect(() => s.runs.replay(id)).toThrow(expect.objectContaining({ code: 'TASK_HAS_OPEN_RUN' }));
    await h.settledPhases(replay.id);
    expect(rows(h, 'execution')).toBe(before + 1);
  });
});

describe('what makes saved code be checked again', () => {
  const changes: [string, (h: VerificationHarness) => void][] = [
    ['a new Python', (h) => h.probe.upgrade({ pythonVersion: '3.15.0' })],
    ['a new package version', (h) => h.probe.upgrade({ packages: [{ name: 'pandas', version: '9.9.9' }] })],
    ['new rules', (h) => { h.rules.version = ACCESS_RULES_VERSION + 1; }],
    ['no approval', forgetApprovals],
  ];
  it.each(changes)('%s: every check and the approval come first', async (_name, change) => {
    const { h, s, template } = await saved();
    change(h);
    const before = started(h);
    const { id } = await start(h, s, template.id);
    await h.settledPhases(id);
    expect(statusOf(h, id)).toBe('awaiting_approval');
    expect(h.checkers.calls.length).toBeGreaterThan(before.checkers);
    expect(pythonSince(h, before.python)).toEqual(['-m']);
    expect(h.repos.approvals.getGranted(id)).toBeUndefined();
  });

  it.each(changes.filter(([name]) => name !== 'new rules'))('%s: one approval makes it ready again', async (_name, change) => {
    const { h, s, template } = await saved();
    change(h);
    await runSavedToCompletion(h, s, template.id, (await stageSimilar(h)).id);
    const before = started(h);
    const { id } = await start(h, s, template.id);
    await h.settledPhases(id);
    expect(statusOf(h, id)).toBe('awaiting_review');
    expect(started(h).checkers).toBe(before.checkers);
  });

  it('a new uv changes nothing, because it is not what runs the code', async () => {
    const { h, s, template } = await saved();
    h.probe.upgrade({ uvVersion: 'uv 9.9.9' });
    const { id } = await start(h, s, template.id);
    await h.settledPhases(id);
    expect(statusOf(h, id)).toBe('awaiting_review');
  });

  it('takes the full path when Python cannot be read, which then says why', async () => {
    const { h, s, template } = await saved();
    h.probe.invalidate();
    h.probe.failWith = new Error('no Python');
    const before = started(h);
    const { id } = await start(h, s, template.id);
    await h.settledPhases(id);
    expect(statusOf(h, id)).toBe('failed');
    expect(started(h).python).toBe(before.python);
  });

  it('checks the new code of a repair, and saving it approves the new revision only', async () => {
    const { h, s, template, revision } = await saved();
    const csv = `order_id,area,amount,ref\n${Array.from({ length: 30 }, (_, index) => `${4000 + index},${['North', 'South'][index % 2]},${index + 0.5},r-${index}`).join('\n')}\n`;
    const upload = await stageSimilar(h, 'nov.csv', csv);
    const preview = h.disclosure.buildPreview([upload.id]);
    const consent = h.disclosure.grantConsent({ uploadIds: [upload.id], payloadDigest: preview.digest, scopeDiagnostics: true });
    enqueueGeneration(h, upload.storedFilename, [{ name: 'area', type: 'string' }]);
    const repair = await s.repairs.startFromTemplate(template.id, { uploadIds: [upload.id], mapping: { columns: [{ inputPosition: 0, sheet: null, expected: 'region', use: 'area' }], sheets: [], decisions: [], note: null }, consent: { consentId: consent.id, payloadDigest: consent.payloadDigest }, timeZone: 'UTC' });
    await h.settledPhases(repair.execution.id);
    expect(statusOf(h, repair.execution.id)).toBe('awaiting_approval');
    await h.approve(repair.execution.id);
    await h.scriptRun.run(repair.execution.id, new AbortController().signal);
    h.review.review(repair.execution.id, { verdict: 'accepted' });
    const second = s.save.save(repair.execution.id, { templateId: template.id }).revision;
    seedRuntime(s, second);
    expect(second.contentDigest).not.toBe(revision.contentDigest);
    expect(s.compatibility.startOf(second)).toMatchObject({ ready: true, reason: null });
    expect(rows(h, 'template_approval')).toBe(2);
  });
});

describe('what the page says above Start', () => {
  it('is ready with the approved access and its reason, and the date of the approval', async () => {
    const { h, s, revision } = await saved(USING_SITE);
    seedRuntime(s, revision);
    expect(s.compatibility.startOf(revision)).toEqual({ ready: true, approvedAt: expect.stringMatching(/Z$/), reason: null, access: [{ ...SITE, reason: 'Gets the rates.' }] });
    h.rules.version += 1;
    expect(s.compatibility.startOf(revision)).toMatchObject({ ready: false, approvedAt: null, reason: 'rules_changed' });
  });

  it('gives each other reason', async () => {
    const { h, s, revision } = await saved();
    expect(s.compatibility.startOf(revision)).toMatchObject({ ready: false, reason: 'runtime_unknown', access: [] });
    seedRuntime(s, revision, true);
    expect(s.compatibility.startOf(revision)).toMatchObject({ ready: false, reason: 'runtime_changed' });
    forgetApprovals(h);
    expect(s.compatibility.startOf(revision)).toEqual({ ready: false, approvedAt: null, reason: 'not_approved', access: null });
  });

  it('copies the approval to a restored revision, which is then ready', async () => {
    const { s, template, revision } = await saved(USING_SITE);
    s.connection.db.transaction((tx) => s.templates.appendRevision(tx, template.id, { sourceExecutionId: null, contentDigest: revision.contentDigest, entrypoint: revision.entrypoint, summary: 'Other', declaredInputs: [], declaredOutputs: [], inputContract: JSON.parse(revision.inputContract), runtimeFingerprint: revision.runtimeFingerprint, runtimeDetail: {}, readsWallClock: false, files: s.templates.listFiles(revision.id).map(({ path, role, content }) => ({ path, role: role as 'script' | 'test' | 'support', content })) }));
    const restored = s.edit.restore(template.id, revision.id, 2);
    seedRuntime(s, revision);
    expect(s.compatibility.startOf(s.templates.getRevision(restored.id)!)).toMatchObject({ ready: true, access: [{ target: 'api.example.com', reason: 'Gets the rates.' }] });
  });

  it('carries what the code uses into the new run without reading it again', async () => {
    const { h, s, template } = await saved(USING_SITE);
    const { id } = await start(h, s, template.id);
    await h.settledPhases(id);
    expect(parseAccess(h.repos.versions.findFinal(id)!.access)).toEqual([SITE]);
  });
});

describe('when something changed after the approval', () => {
  it('starts nothing for one changed byte in a stored file, and says so', async () => {
    const { h, s, template, revision } = await saved();
    const upload = await stageSimilar(h);
    const checked = s.compatibility.checkStaged(template.id, { uploadIds: [upload.id], timeZone: 'UTC' });
    const { client } = h.store.connection;
    for (const { name } of client.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'template_revision_file'").all() as { name: string }[]) client.exec(`DROP TRIGGER ${name}`);
    client.prepare("UPDATE template_revision_file SET content = content || ' ' WHERE revision_id = ? AND path = 'main.py'").run(revision.id);
    const before = [started(h), rows(h, 'execution')];
    const broken = expect.objectContaining({ code: 'REVISION_INTEGRITY' });
    expect(() => s.compatibility.startOf(revision)).toThrow(broken);
    expect(() => s.runs.start(template.id, { uploadIds: [upload.id], compatibilityDigest: checked.digest, asOf: checked.asOf, timeZone: 'UTC' })).toThrow(broken);
    expect([started(h), rows(h, 'execution')]).toEqual(before);
  });

  it('starts nothing when Python changes between Start and the script', async () => {
    const { h, s, template } = await saved();
    const probe = h.probe.probe.bind(h.probe);
    // The gate in front of the script asks for a fresh answer; the decision to skip the checks does not.
    h.probe.probe = (signal, options) => { if (options?.fresh) h.probe.upgrade({ pythonVersion: '3.15.0' }); return probe(signal, options); };
    const before = started(h);
    const { id } = await start(h, s, template.id);
    await h.settledPhases(id);
    expect(h.repos.executions.getById(id)).toMatchObject({ status: 'failed', errorCode: 'APPROVAL_STALE', errorMessage: expect.stringMatching(/Python environment changed/) });
    expect(started(h).python).toBe(before.python);
    expect(rows(h, 'artifact')).toBe(1);
  });

  it('is interrupted by a restart while the script runs, and can be run again', async () => {
    let release!: () => void;
    const running = new Promise<void>((resolve) => { release = resolve; });
    const { h, s, template } = await saved({ extraRuns: [{ ...PRODUCING, waitUntil: running }] });
    const { id } = await start(h, s, template.id);
    for (let spin = 0; spin < 200 && statusOf(h, id) !== 'executing'; spin += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(h.repos.executions.listActive().map((row) => row.id)).toContain(id);
    await h.registry.abort(id);
    release();
    await h.settledPhases(id);
    h.store.connection.client.prepare("update execution set status = 'executing' where id = ?").run(id);
    expect(h.repos.executions.markInterrupted(id)).toMatchObject({ status: 'failed', errorCode: 'EXECUTION_INTERRUPTED' });
    const replay = s.runs.replay(id);
    await h.settledPhases(replay.id);
    expect(statusOf(h, replay.id)).toBe('awaiting_review');
  });

  it('can be cancelled while the script runs', async () => {
    const { h, s, template } = await saved({ extraRuns: [{ waitUntil: new Promise(() => undefined) }] });
    const before = started(h).python;
    const { id } = await start(h, s, template.id);
    for (let spin = 0; spin < 200 && started(h).python === before; spin += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    await h.registry.abort(id);
    expect(h.repos.executions.getById(id)).toMatchObject({ status: 'aborted', errorCode: null });
    expect(h.repos.scriptRuns.getByExecution(id)).toMatchObject({ status: 'aborted' });
  });
});
