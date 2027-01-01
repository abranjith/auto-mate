// FEAT-121 TASK-001, TASK-002, TASK-006: describing a saved task, and using an earlier revision again.
import { SavedApprovals } from '../../reuse/index';
import { TemplateApprovalRepository } from '../../db/repositories/template-approval-repository';
import { afterEach, describe, expect, it } from 'vitest';
import { computeVersionDigest, sha256Hex, type InputContract, type RepairMapping } from '@automate/core';
import { TemplateRepository, type RevisionInput } from '../../db/repositories/template-repository';
import { HomeRepository } from '../../db/repositories/home-repository';
import { TemplateEditService } from '../../reuse/index';
import { capturingLogger } from '../support/history-app';
import { createTempStore, type TempStore } from '../support/ingestion-fixtures';
import { acceptedHarness, enqueueGeneration, reuseServices, rows, runSavedToCompletion, stageSimilar } from '../support/reuse-harness';
import type { VerificationHarness } from '../support/verification-harness';

const stores: TempStore[] = [];
const harnesses: VerificationHarness[] = [];
afterEach(async () => { for (const store of stores.splice(0)) store.dispose(); await Promise.all(harnesses.splice(0).map((h) => h.dispose())); });

const REQUEST = 'Sum the sales by region.';
const LATER = new Date('2030-01-02T03:04:05Z');
const contract: InputContract = { version: 1, inputs: [], rules: [], notes: [{ question: 'Which?', answer: 'All' }] };

/** A revision whose code, note, and assumptions differ by `n`, so a copy can be told from its neighbors. */
function revision(n: number): RevisionInput {
  const files = [{ path: 'main.py', role: 'script' as const, content: `print(${n})\n` }, { path: 'test_main.py', role: 'test' as const, content: 'def test_x():\n    pass\n' }];
  return { sourceExecutionId: null, contentDigest: computeVersionDigest(files.map((file) => ({ path: file.path, sha256: sha256Hex(file.content) }))), entrypoint: 'main.py', summary: `Summary ${n}`, declaredInputs: [], declaredOutputs: [], inputContract: contract, runtimeFingerprint: String(n).repeat(64), runtimeDetail: { pythonVersion: `3.14.${n}` }, readsWallClock: n % 2 === 1, note: `Note ${n}`, assumptions: [`Assumed ${n}`], files };
}

/** One saved task with `count` revisions, on a bare database. */
function setup(count = 1) {
  const store = createTempStore('automate-template-edit-'); stores.push(store);
  const templates = new TemplateRepository(store.connection);
  const log = capturingLogger();
  const service = new TemplateEditService({ saved: new SavedApprovals({ approvals: new TemplateApprovalRepository(store.connection), templates }), connection: store.connection, templates, logger: log.logger, now: () => LATER });
  const create = (name = 'Monthly') => store.connection.db.transaction((tx) => templates.createWithFirstRevision(tx, { name, description: REQUEST, manualMinutes: 45 }, revision(1)).template);
  const template = create();
  for (let n = 2; n <= count; n += 1) store.connection.db.transaction((tx) => templates.appendRevision(tx, template.id, revision(n)));
  const byNumber = (number: number) => templates.listRevisions(template.id).find((row) => row.revisionNumber === number)!;
  const everything = () => JSON.stringify(['task_template', 'template_revision', 'template_revision_file'].map((table) => store.connection.client.prepare(`select * from ${table} order by id`).all()));
  return { store, templates, service, create, template, byNumber, everything, log };
}

describe('TemplateEditService.edit', () => {
  it.each([
    ['both', { name: '  New name  ', description: '  My words  ' }, { name: 'New name', editedDescription: 'My words' }],
    ['only the name', { name: 'New name' }, { name: 'New name' }],
    ['only the description', { description: 'My words' }, { editedDescription: 'My words' }],
    ['only the time by hand', { manualMinutes: 90 }, { manualMinutes: 90 }],
    ['the time by hand, cleared', { manualMinutes: null }, { manualMinutes: null }],
  ] as const)('changes %s, and leaves the request and the revisions alone', (_case, request, changed) => {
    const f = setup(2);
    const revisions = f.templates.listRevisions(f.template.id);
    expect(f.service.edit(f.template.id, request)).toEqual({ ...f.template, ...changed, updatedAt: LATER });
    expect(f.templates.listRevisions(f.template.id)).toEqual(revisions);
  });
  it.each([null, '', '   ', REQUEST, `  ${REQUEST}\n`])('goes back to the original request for %j', (description) => {
    const f = setup();
    f.service.edit(f.template.id, { description: 'My words' });
    expect(f.service.edit(f.template.id, { description })).toMatchObject({ editedDescription: null, description: REQUEST });
  });
  it('lets two saved tasks share a name, and names an unknown one', () => {
    const f = setup();
    const other = f.create('Other');
    expect(f.service.edit(other.id, { name: 'Monthly' }).name).toBe('Monthly');
    expect(() => f.service.edit(999, { name: 'X' })).toThrow(expect.objectContaining({ code: 'TEMPLATE_NOT_FOUND' }));
  });
  it('logs which fields changed, never what they say', () => {
    const f = setup();
    f.service.edit(f.template.id, { name: 'SECRET-NAME', description: 'SECRET-WORDS' });
    expect(f.log.lines.join('')).toContain('"fields":["name","description"]');
    expect(f.log.lines.join('')).not.toMatch(/SECRET/);
  });
});

describe('TemplateEditService.restore', () => {
  it('copies revision 1 of 3 as revision 4 and leaves 1 to 3 byte for byte as they were', () => {
    const f = setup(3);
    const before = f.templates.listRevisions(f.template.id), files = (id: number) => f.templates.listFiles(id).map(({ path, role, content, sha256 }) => ({ path, role, content, sha256 }));
    const source = f.byNumber(1);
    const restored = f.service.restore(f.template.id, source.id, 3);
    expect(restored).toEqual({ ...source, id: restored.id, createdAt: restored.createdAt, revisionNumber: 4, restoredFromRevisionNumber: 1 });
    expect(files(restored.id)).toEqual(files(source.id));
    expect(f.templates.listRevisions(f.template.id).slice(1)).toEqual(before);
    expect(f.templates.getCurrentRevision(f.template.id)).toEqual(restored);
    expect(f.templates.getById(f.template.id)).toEqual(f.template);
  });
  it('names the revision that was chosen when a restored copy is restored', () => {
    const f = setup(2);
    const copy = f.service.restore(f.template.id, f.byNumber(1).id, 2);
    f.service.restore(f.template.id, f.byNumber(2).id, 3);
    expect(f.service.restore(f.template.id, copy.id, 4)).toMatchObject({ revisionNumber: 5, restoredFromRevisionNumber: 3, contentDigest: copy.contentDigest });
  });
  it('refuses the current revision, a stale number, another saved task\'s revision, and unknown ids, writing nothing', () => {
    const f = setup(2);
    const other = f.templates.getCurrentRevision(f.create('Other').id)!;
    const before = f.everything();
    const refused = (templateId: number, revisionId: number, current: number) => { try { f.service.restore(templateId, revisionId, current); return 'restored'; } catch (cause) { return (cause as { code: string }).code; } };
    expect(refused(f.template.id, f.byNumber(2).id, 2)).toBe('VALIDATION_ERROR');
    expect(refused(f.template.id, f.byNumber(1).id, 1)).toBe('TEMPLATE_CHANGED');
    expect(refused(f.template.id, other.id, 2)).toBe('TEMPLATE_REVISION_NOT_FOUND');
    expect(refused(f.template.id, 999, 2)).toBe('TEMPLATE_REVISION_NOT_FOUND');
    expect(refused(999, f.byNumber(1).id, 2)).toBe('TEMPLATE_NOT_FOUND');
    expect(f.everything()).toBe(before);
  });
  it('refuses a file that no longer matches its digest, writing nothing', () => {
    const f = setup(2);
    f.store.connection.client.exec('DROP TRIGGER template_revision_file_immutable');
    f.store.connection.client.prepare("update template_revision_file set content = 'print(9)' where revision_id = ? and path = 'main.py'").run(f.byNumber(1).id);
    const before = f.everything();
    expect(() => f.service.restore(f.template.id, f.byNumber(1).id, 2)).toThrow(expect.objectContaining({ code: 'REVISION_INTEGRITY' }));
    expect(f.everything()).toBe(before);
  });
  it('keeps the time by hand and logs only revision numbers', () => {
    const f = setup(2);
    f.service.restore(f.template.id, f.byNumber(1).id, 2);
    expect(f.templates.getById(f.template.id)!.manualMinutes).toBe(45);
    expect(f.log.lines.join('')).toContain('"fromRevision":1,"toRevision":3');
    expect(f.log.lines.join('')).not.toMatch(/Note 1|Summary 1|Monthly/);
  });
});

describe('an edited or restored saved task in later runs', () => {
  async function saved() {
    const h = await acceptedHarness(); harnesses.push(h);
    const s = reuseServices(h);
    return { h, s, saved: s.save.save(h.execution.id, { name: 'Monthly' }) };
  }
  const RENAMED = `order_id,area,amount,ref\n${Array.from({ length: 30 }, (_, index) => `${4000 + index},${['North', 'South'][index % 2]},${index + 0.5},r-${index}`).join('\n')}\n`;

  it('runs under the new name with the original request, and an earlier run keeps the old name', async () => {
    const { h, s, saved: { template } } = await saved();
    const first = await runSavedToCompletion(h, s, template.id, (await stageSimilar(h, 'oct.csv')).id);
    const home = new HomeRepository(h.store.connection);
    expect(home.getNumbers().handTime).toBeNull();
    s.edit.edit(template.id, { name: 'Renamed', description: 'EDITED-WORDS', manualMinutes: 90 });
    expect(home.getNumbers().handTime).toEqual({ minutes: 90, reruns: 1 });
    const second = await runSavedToCompletion(h, s, template.id, (await stageSimilar(h, 'nov.csv')).id);
    expect(second.task).toMatchObject({ name: 'Renamed', description: h.task.description });
    expect(h.repos.reuse.getByExecution(first.execution.id)!.templateName).toBe('Monthly');
    expect(h.repos.reuse.getByExecution(second.execution.id)!.templateName).toBe('Renamed');
    s.edit.edit(template.id, { manualMinutes: null });
    expect(home.getNumbers().handTime).toBeNull();
  });

  it('asks the AI for the original request on a repair, never the edited words', async () => {
    const { h, s, saved: { template } } = await saved();
    s.edit.edit(template.id, { name: 'Renamed', description: 'EDITED-WORDS' });
    const upload = await stageSimilar(h, 'nov.csv', RENAMED);
    const mapping: RepairMapping = { columns: [{ inputPosition: 0, sheet: null, expected: 'region', use: 'area' }], sheets: [], decisions: [], note: null };
    const preview = h.disclosure.buildPreview([upload.id]);
    const consent = h.disclosure.grantConsent({ uploadIds: [upload.id], payloadDigest: preview.digest, scopeDiagnostics: true });
    enqueueGeneration(h, upload.storedFilename, [{ name: 'area', type: 'string' }]);
    const repair = await s.repairs.startFromTemplate(template.id, { uploadIds: [upload.id], mapping, consent: { consentId: consent.id, payloadDigest: consent.payloadDigest }, timeZone: 'UTC' });
    await h.settledPhases(repair.execution.id);
    const prompt = h.provider.sessions.at(-1)!.prompts.join('\n');
    expect(prompt).toContain(h.task.description);
    expect(prompt).not.toContain('EDITED-WORDS');
    expect(repair.task).toMatchObject({ name: 'Renamed', description: h.task.description });
  });

  it('uses the restored revision next, refuses an older fit check, and leaves a finished run and its replay alone', async () => {
    const { h, s, saved: { template, revision: first } } = await saved();
    const upload = await stageSimilar(h, 'oct.csv');
    const run = await runSavedToCompletion(h, s, template.id, upload.id);
    const files = [{ path: 'main.py', role: 'script' as const, content: '# another version\n' }];
    h.store.connection.db.transaction((tx) => s.templates.appendRevision(tx, template.id, { ...revision(2), contentDigest: computeVersionDigest(files.map((file) => ({ path: file.path, sha256: sha256Hex(file.content) }))), inputContract: JSON.parse(first.inputContract) as InputContract, runtimeDetail: JSON.parse(first.runtimeDetail), files }));
    const next = await stageSimilar(h, 'nov.csv');
    const stale = s.compatibility.checkStaged(template.id, { uploadIds: [next.id], timeZone: 'UTC' });
    const restored = s.edit.restore(template.id, first.id, 2);
    expect(() => s.runs.start(template.id, { uploadIds: [next.id], compatibilityDigest: stale.digest, asOf: stale.asOf, timeZone: 'UTC' })).toThrow(expect.objectContaining({ code: 'COMPATIBILITY_STALE' }));
    const replay = s.runs.replay(run.execution.id);
    await h.settledPhases(replay.id);
    expect(h.repos.versions.findFinal(replay.id)!.contentDigest).toBe(first.contentDigest);
    expect(h.repos.executions.getById(replay.id)!.status).toBe('awaiting_review');
    const again = await runSavedToCompletion(h, s, template.id, next.id);
    expect(h.repos.reuse.getByExecution(again.execution.id)).toMatchObject({ revisionNumber: restored.revisionNumber, revisionDigest: first.contentDigest });
  });

  it('restores a revision whose source task was deleted', async () => {
    const { h, s, saved: { template, revision: first } } = await saved();
    h.store.connection.db.transaction((tx) => s.templates.appendRevision(tx, template.id, revision(2)));
    h.repos.tasks.deleteOwnedRows(h.task.id);
    expect(s.templates.getRevision(first.id)!.sourceExecutionId).toBeNull();
    expect(s.edit.restore(template.id, first.id, 2)).toMatchObject({ revisionNumber: 3, contentDigest: first.contentDigest });
    expect(rows(h, 'template_revision')).toBe(3);
  });
});
