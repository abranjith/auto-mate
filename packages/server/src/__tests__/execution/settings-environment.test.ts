// FEAT-121 TASK-003: which settings reach Python, and when.
import { afterEach, describe, expect, it } from 'vitest';
import { runSettingsEnvironment, usualSettingsEnvironment } from '../../execution/settings-environment';
import type { FakePythonRunner } from '../../execution/testing/fake-python-runner';
import { reuseServices, PRODUCING } from '../support/reuse-harness';
import { MONTHS, TOTAL_ROW, withSettings } from '../support/settings-fixture';
import { createVerificationHarness, type VerificationHarness, type VerificationHarnessOptions } from '../support/verification-harness';

const harnesses: VerificationHarness[] = [];
afterEach(async () => { await Promise.all(harnesses.splice(0).map((h) => h.dispose())); });

/** Generate, check, and stop for approval. The three Python runs are the AI's tests, the checks, and the real run. */
async function atGate(options: VerificationHarnessOptions = {}) {
  const h = await createVerificationHarness({ pythonRuns: [{}, {}, PRODUCING], onApproved: () => undefined, ...options });
  harnesses.push(h);
  expect((await h.runToGate()).status).toBe('awaiting_approval');
  return h;
}
const approveAndRun = async (h: VerificationHarness) => { await h.approve(); await h.scriptRun.run(h.execution.id, new AbortController().signal); };
const sent = (h: VerificationHarness) => (h.runner as FakePythonRunner).requests.map(({ env }) => env.AUTOMATE_SETTINGS);
const stored = JSON.stringify([MONTHS]);

describe('settings environment', () => {
  it('gives the checks the usual values and the run its own', () => {
    expect(usualSettingsEnvironment({ declaredSettings: stored })).toEqual({ AUTOMATE_SETTINGS: '{"months":6}' });
    expect(runSettingsEnvironment({ declaredSettings: stored }, { settingValues: '{"months":12}' })).toEqual({ AUTOMATE_SETTINGS: '{"months":12}' });
    expect(runSettingsEnvironment({ declaredSettings: stored }, { settingValues: null })).toEqual({ AUTOMATE_SETTINGS: '{"months":6}' });
  });
  it('adds nothing for code without settings', () => {
    expect(usualSettingsEnvironment({ declaredSettings: null })).toEqual({});
    expect(runSettingsEnvironment({ declaredSettings: null }, { settingValues: null })).toEqual({});
  });
  it.each([['{', null], [stored, '{"months":99}'], [stored, '{"weeks":1}']])('refuses stored text that is not valid: %s with %s', (declaredSettings, settingValues) => {
    expect(() => runSettingsEnvironment({ declaredSettings }, { settingValues })).toThrow(expect.objectContaining({ code: 'REVISION_INTEGRITY' }));
  });
});

describe('a generated run with a setting', () => {
  it('shows it at approval and in the record, and passes it to the checks and the real run but not to the tests of the AI', async () => {
    const logLines: string[] = [];
    const h = await atGate({ ...withSettings([MONTHS, TOTAL_ROW]), logLines });
    const settings = [{ label: 'Older than', value: '6 months', usual: '6 months', changed: false }, { label: 'Add a total row', value: 'No', usual: 'No', changed: false }];
    expect(h.intents.buildRunIntent(h.execution.id).intent.settings).toEqual(settings);
    await approveAndRun(h);
    expect(h.repos.executions.getById(h.execution.id)!.status).toBe('awaiting_review');
    expect(sent(h)).toEqual([undefined, '{"months":6,"total_row":false}', '{"months":6,"total_row":false}']);
    expect(reuseServices(h).history.getRunRecord(h.execution.id)!.settings).toEqual(settings);
    expect(logLines.join('\n')).toContain('"settingCount":2');
    expect(logLines.join('\n')).not.toMatch(/months|total_row|Older than|total row/);
  });

  it('leaves out the key, the approval field, and the record field for code without settings', async () => {
    const h = await atGate();
    expect(h.intents.buildRunIntent(h.execution.id).intent).not.toHaveProperty('settings');
    await approveAndRun(h);
    for (const { env } of (h.runner as FakePythonRunner).requests) expect(env).not.toHaveProperty('AUTOMATE_SETTINGS');
    expect(reuseServices(h).history.getRunRecord(h.execution.id)).not.toHaveProperty('settings');
  });

  it('needs a new approval when a stored value changes after the person looked', async () => {
    const h = await atGate(withSettings([MONTHS]));
    const seen = h.intents.buildRunIntent(h.execution.id).intentDigest;
    h.store.connection.client.prepare('UPDATE execution SET setting_values = ? WHERE id = ?').run('{"months":12}', h.execution.id);
    expect(h.intents.buildRunIntent(h.execution.id).intent.settings).toEqual([{ label: 'Older than', value: '12 months', usual: '6 months', changed: true }]);
    await expect(h.approval.decide(h.execution.id, { intentDigest: seen, decision: 'approved', acknowledgedWarnings: true })).rejects.toMatchObject({ code: 'APPROVAL_INTENT_MISMATCH' });
  });
});
