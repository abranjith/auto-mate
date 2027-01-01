// FEAT-121 TASK-004 and TASK-005: a saved task keeps its settings, and a run can change them.
import { afterEach, describe, expect, it } from 'vitest';
import { Value } from '@sinclair/typebox/value';
import { SavePreviewResponseSchema, type RepairMapping } from '@automate/core';
import type { FakePythonRunner } from '../../execution/testing/fake-python-runner';
import { migrateDatabase } from '../../db/migrate';
import { presentRevision } from '../../reuse/presenters';
import { acceptedHarness, forgetApprovals, enqueueGeneration, reuseServices, rows, runSavedToCompletion, stageSimilar, type ReuseServices } from '../support/reuse-harness';
import { MONTHS, TOTAL_ROW, scriptReading, withSettings } from '../support/settings-fixture';
import type { VerificationHarness } from '../support/verification-harness';

const harnesses: VerificationHarness[] = [];
afterEach(async () => { await Promise.all(harnesses.splice(0).map((h) => h.dispose())); });

type Options = Parameters<typeof acceptedHarness>[0];
async function accepted(options: Options = withSettings([MONTHS])) {
  const h = await acceptedHarness(options); harnesses.push(h);
  return { h, s: reuseServices(h) };
}
async function saved(options?: Options) {
  const { h, s } = await accepted(options);
  return { h, s, ...s.save.save(h.execution.id, { name: 'Monthly sales' }) };
}
const shown = (s: ReuseServices, revisionId: number) => presentRevision(s.templates.getRevision(revisionId)!, s.templates.listFiles(revisionId)).settings;
const TABLES = ['task', 'execution', 'execution_input_binding', 'execution_reuse', 'code_version', 'code_file'];
const counts = (h: VerificationHarness) => TABLES.map((table) => rows(h, table));
const sentSettings = (h: VerificationHarness) => (h.runner as FakePythonRunner).requests.map(({ env }) => env.AUTOMATE_SETTINGS);
/** Attach a fresh file and check it, ready to start. */
async function ready(h: VerificationHarness, s: ReuseServices, templateId: number) {
  const upload = await stageSimilar(h);
  const checked = s.compatibility.checkStaged(templateId, { uploadIds: [upload.id], timeZone: 'UTC' });
  return { uploadIds: [upload.id], compatibilityDigest: checked.digest, asOf: checked.asOf, timeZone: 'UTC' };
}

describe('saving a run with settings', () => {
  it('previews them, keeps them in the revision, and shows them', async () => {
    const { h, s } = await accepted(withSettings([MONTHS, TOTAL_ROW]));
    const preview = s.save.preview(h.execution.id);
    expect(Value.Check(SavePreviewResponseSchema, preview)).toBe(true);
    expect(preview).toMatchObject({ keeps: { settings: [MONTHS, TOTAL_ROW] }, lostSettings: [] });
    const { revision } = s.save.save(h.execution.id, {});
    expect(JSON.parse(revision.declaredSettings!)).toEqual([MONTHS, TOTAL_ROW]);
    expect(shown(s, revision.id)).toEqual([MONTHS, TOTAL_ROW]);
  });

  it('stores NULL and shows nothing for a run without any', async () => {
    const { h, s, revision } = await saved({});
    expect(revision.declaredSettings).toBeNull();
    expect(shown(s, revision.id)).toEqual([]);
    expect(s.save.preview(h.execution.id)).toMatchObject({ keeps: { settings: [] }, lostSettings: [] });
  });

  it('brings back the settings of a restored revision', async () => {
    const { s, template, revision } = await saved();
    const copy = { ...revision, declaredInputs: [], declaredOutputs: [], inputContract: JSON.parse(revision.inputContract), runtimeDetail: {}, sourceExecutionId: null, assumptions: null, files: s.templates.listFiles(revision.id).map(({ path, role, content }) => ({ path, role, content })) };
    const second = s.connection.db.transaction((tx) => s.templates.appendRevision(tx, template.id, { ...copy, declaredSettings: [] } as never));
    expect(second.declaredSettings).toBeNull();
    s.edit.restore(template.id, revision.id, 2);
    expect(s.templates.getCurrentRevision(template.id)).toMatchObject({ revisionNumber: 3, declaredSettings: revision.declaredSettings });
  });

  it('refuses a direct change to the settings of a revision', async () => {
    const { h, revision } = await saved();
    expect(() => h.store.connection.client.prepare("UPDATE template_revision SET declared_settings = '[]' WHERE id = ?").run(revision.id)).toThrow(/immutable/);
  });
});

describe('repairing a saved task that has settings', () => {
  const STALE = { name: 'stale_weeks', label: 'Stale after', kind: 'number', default: 37, min: 2, max: 90, integer: true, unit: 'weeks' } as const;
  const NOTHING: RepairMapping = { columns: [], sheets: [], decisions: [], note: 'Round the totals.' };
  /** Repair with new code that has these settings, and accept the result. */
  async function repaired(kept: readonly (typeof STALE | typeof TOTAL_ROW)[]) {
    const { h, s, template } = await saved(withSettings([STALE]));
    const upload = await stageSimilar(h);
    const { digest } = h.disclosure.buildPreview([upload.id]);
    const consent = h.disclosure.grantConsent({ uploadIds: [upload.id], payloadDigest: digest, scopeDiagnostics: true });
    enqueueGeneration(h, upload.storedFilename, undefined, kept.length ? { script: scriptReading(kept), finalize: { declaredSettings: kept } } : {});
    const repair = await s.repairs.startFromTemplate(template.id, { uploadIds: [upload.id], mapping: NOTHING, consent: { consentId: consent.id, payloadDigest: consent.payloadDigest }, timeZone: 'UTC' });
    await h.settledPhases(repair.execution.id);
    await h.approve(repair.execution.id);
    await h.scriptRun.run(repair.execution.id, new AbortController().signal);
    h.review.review(repair.execution.id, { verdict: 'accepted' });
    return { h, s, template, executionId: repair.execution.id };
  }

  it('sends the AI no setting, names a lost one, and still saves the new version', async () => {
    const { h, s, template, executionId } = await repaired([]);
    expect(h.provider.sessions.at(-1)!.prompts.join('\n')).not.toMatch(/stale_weeks|Stale after|\b37\b|\bweeks\b/);
    expect(s.save.preview(executionId)).toMatchObject({ promoteTarget: { nextRevisionNumber: 2 }, keeps: { settings: [] }, lostSettings: ['Stale after'] });
    expect(s.save.save(executionId, { templateId: template.id }).revision).toMatchObject({ revisionNumber: 2, declaredSettings: null });
  });

  it.each([['the same setting', [STALE]], ['one more setting', [STALE, TOTAL_ROW]]])('warns about nothing for %s', async (_name, kept) => {
    const { s, executionId } = await repaired(kept);
    expect(s.save.preview(executionId)).toMatchObject({ keeps: { settings: kept }, lostSettings: [] });
  });
});

describe('running a saved task with settings', () => {
  it('uses the changed value for the run and the usual one for the checks, and sends nothing to the AI', async () => {
    const logLines: string[] = [];
    const { h, s, template, revision } = await saved({ ...withSettings([MONTHS]), logLines });
    forgetApprovals(h);
    const sessions = h.provider.sessions.length, transmissions = rows(h, 'disclosure_transmission'), before = sentSettings(h).length;
    const run = await runSavedToCompletion(h, s, template.id, (await stageSimilar(h)).id, { months: 12 });
    const id = run.execution.id;
    expect(h.repos.executions.getById(id)).toMatchObject({ status: 'completed', settingValues: '{"months":12}' });
    expect(sentSettings(h).slice(before)).toEqual(['{"months":6}', '{"months":12}']);
    const changed = [{ label: 'Older than', value: '12 months', usual: '6 months', changed: true }];
    expect(h.intents.buildRunIntent(id).intent.settings).toEqual(changed);
    expect(s.history.getRunRecord(id)!.settings).toEqual(changed);
    expect(h.repos.versions.findFinal(id)).toMatchObject({ contentDigest: revision.contentDigest, declaredSettings: revision.declaredSettings });
    expect([h.provider.sessions.length, rows(h, 'disclosure_transmission')]).toEqual([sessions, transmissions]);
    expect(logLines.join('\n')).not.toMatch(/months|Older than/);
  });

  it.each<[string, Record<string, unknown> | undefined, string]>([
    ['none given', undefined, '{"months":6,"total_row":false}'],
    ['one of two given', { total_row: true }, '{"months":6,"total_row":true}'],
    ['both given', { total_row: false, months: 1 }, '{"months":1,"total_row":false}'],
  ])('stores every value with %s', async (_name, settings, stored) => {
    const { h, s, template } = await saved(withSettings([MONTHS, TOTAL_ROW]));
    const { execution } = s.runs.start(template.id, { ...await ready(h, s, template.id), ...(settings ? { settings } : {}) });
    expect(execution.settingValues).toBe(stored);
  });

  it('repeats the same values on Run again exactly, after a restore and after the saved task is deleted', async () => {
    const { h, s, template, revision } = await saved();
    const run = await runSavedToCompletion(h, s, template.id, (await stageSimilar(h)).id, { months: 12 });
    s.connection.db.transaction((tx) => s.templates.appendRevision(tx, template.id, { sourceExecutionId: null, contentDigest: revision.contentDigest, entrypoint: revision.entrypoint, summary: 'Other', declaredInputs: [], declaredOutputs: [], inputContract: JSON.parse(revision.inputContract), runtimeFingerprint: revision.runtimeFingerprint, runtimeDetail: {}, readsWallClock: false, files: s.templates.listFiles(revision.id).map(({ path, role, content }) => ({ path, role: role as 'script' | 'test' | 'support', content })) }));
    s.edit.restore(template.id, revision.id, 2);
    const replayed = async (from: number) => {
      const replay = s.runs.replay(from);
      await h.settledPhases(replay.id);
      expect(h.repos.executions.getById(replay.id)!.settingValues).toBe('{"months":12}');
      if (h.repos.executions.getById(replay.id)!.status === 'awaiting_approval') {
        await h.approve(replay.id);
        await h.scriptRun.run(replay.id, new AbortController().signal);
      }
      h.review.review(replay.id, { verdict: 'accepted' });
      expect(sentSettings(h).at(-1)).toBe('{"months":12}');
      return replay.id;
    };
    const first = await replayed(run.execution.id);
    s.templates.delete(template.id);
    await replayed(first);
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['an unknown name', { weeks: 12 }, 'This saved task does not have one of the settings you sent. Reload it and choose again.'],
    ['the wrong type', { months: '12' }, 'Older than must be a whole number from 1 to 60.'],
    ['a value out of range', { months: 61 }, 'Older than must be a whole number from 1 to 60.'],
  ])('refuses %s before anything is written', async (_name, settings, message) => {
    const { h, s, template } = await saved();
    const request = await ready(h, s, template.id);
    const before = counts(h);
    expect(() => s.runs.start(template.id, { ...request, settings })).toThrow(expect.objectContaining({ code: 'VALIDATION_ERROR', message }));
    expect(counts(h)).toEqual(before);
    expect(s.runs.start(template.id, { ...request, settings: { months: 60 } }).execution.settingValues).toBe('{"months":60}');
  });

  it('refuses settings for a saved task that has none', async () => {
    const { h, s, template } = await saved({});
    const request = await ready(h, s, template.id);
    const before = counts(h);
    expect(() => s.runs.start(template.id, { ...request, settings: { months: 6 } })).toThrow('This saved task has no settings to change.');
    expect(counts(h)).toEqual(before);
    expect(s.runs.start(template.id, { ...request, settings: {} }).execution.settingValues).toBeNull();
  });

  it('refuses a revision whose stored settings cannot be read, and creates no task', async () => {
    const { h, s, template, revision } = await saved();
    const request = await ready(h, s, template.id);
    h.store.connection.client.exec('DROP TRIGGER template_revision_settings_immutable');
    h.store.connection.client.prepare("UPDATE template_revision SET declared_settings = '[{\"name\":\"months\"}]' WHERE id = ?").run(revision.id);
    const before = counts(h);
    expect(() => s.runs.start(template.id, request)).toThrow(expect.objectContaining({ code: 'REVISION_INTEGRITY' }));
    expect(counts(h)).toEqual(before);
    expect(shown(s, revision.id)).toEqual([]);
  });
});

describe('a saved task from before settings existed', () => {
  it('is migrated, and runs with no settings anywhere', async () => {
    const { h, s, template } = await saved({});
    const { client } = h.store.connection;
    // Take the database back to the schema before FEAT-121, with this revision in it.
    client.exec('DROP TRIGGER template_revision_settings_immutable');
    for (const [table, column] of [['code_version', 'declared_settings'], ['execution', 'setting_values'], ['task_template', 'edited_description'], ['template_revision', 'declared_settings'], ['template_revision', 'restored_from_revision_number']]) client.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
    expect(client.prepare("DELETE FROM __drizzle_migrations WHERE name LIKE '%saved_task_settings%'").run().changes).toBe(2);
    migrateDatabase(h.store.connection);
    forgetApprovals(h);
    const run = await runSavedToCompletion(h, s, template.id, (await stageSimilar(h)).id);
    expect(h.repos.executions.getById(run.execution.id)).toMatchObject({ status: 'completed', settingValues: null });
    expect(sentSettings(h).every((value) => value === undefined)).toBe(true);
    expect(h.intents.buildRunIntent(run.execution.id).intent).not.toHaveProperty('settings');
    expect(s.history.getRunRecord(run.execution.id)).not.toHaveProperty('settings');
  });
});
