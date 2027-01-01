// FEAT-118 across services, asserted on stored rows and on what the raw runner
// was asked to start.
import { afterEach, describe, expect, it } from 'vitest';
import type { FakeAgentStep } from '../agent/testing/fake-agent-provider';
import { ACCESS_RULES_VERSION } from '@automate/core';
import type { FakePythonRunner } from '../execution/testing/fake-python-runner';
import { blockText, type FakeSafeguard } from '../safeguard/testing/fake-safeguard';
import { finalizeStep, writeSteps } from './support/generation-harness';
import { RUN_TESTS } from './support/verification-fixtures';
import { createVerificationHarness, type VerificationHarness, type VerificationHarnessOptions } from './support/verification-harness';

const harnesses: VerificationHarness[] = [];
afterEach(async () => { await Promise.all(harnesses.splice(0).map((h) => h.dispose())); });
async function harness(options: VerificationHarnessOptions) {
  const h = await createVerificationHarness(options);
  harnesses.push(h);
  return h;
}
const started = (h: VerificationHarness) => (h.runner as FakePythonRunner).requests.map(({ args }) => args[0]);

describe('safeguards, end to end', () => {
  it('blocks a test that starts another program, lets the agent repair it, and reaches the gate', async () => {
    const bad: FakeAgentStep = { call: { tool: 'write_test', args: { path: 'test_main.py', content: 'import subprocess\n' } } };
    const h = await harness({
      safeguard: blockText('import subprocess'),
      steps: (upload) => { const input = upload!.storedFilename; return [writeSteps(input)[0]!, bad, RUN_TESTS, ...writeSteps(input), RUN_TESTS, finalizeStep(input)]; },
    });
    expect((await h.runToGate()).status).toBe('awaiting_approval');
    expect(h.repos.attempts.listByExecution(h.execution.id).map(({ status }) => status)).toEqual(['blocked', 'passed']);
    // Generation started Python once, for the repaired attempt; verification reran the tests.
    expect(started(h)).toEqual(['-m', '-m']);
  });

  it('refuses to start a run that was waiting for approval under older rules', async () => {
    const rule = { active: false };
    const h = await harness({ remember: false, safeguard: () => (rule.active ? { findings: [{ path: 'main.py', line: 1, column: 1, rule: 'network_access', name: 'socket' }] } : {}) });
    expect((await h.runToGate()).status).toBe('awaiting_approval');
    h.store.connection.client.exec("DELETE FROM verification_check WHERE check_key = 'safeguard'");
    rule.active = true;
    const before = started(h);
    await h.approve();
    await h.settledPhases(h.execution.id);
    expect(started(h)).toEqual(before);
    expect(h.repos.scriptRuns.getByExecution(h.execution.id)).toMatchObject({ status: 'errored', producedOutputCount: null });
    expect(h.repos.executions.getById(h.execution.id)).toMatchObject({ status: 'failed', errorCode: 'SAFEGUARD_BLOCKED' });
    expect(h.repos.artifacts.listByExecution(h.execution.id)).toEqual([]);
  });

  it('reads one version once, for its tests, its checks, and the approved run, and reads a changed byte again', async () => {
    const entry = { kind: 'website' as const, target: 'api.example.com', actions: ['gets' as const], places: [{ path: 'main.py', line: 1 }] };
    const h = await harness({ safeguard: () => ({ access: [entry] }), finalize: { access: [{ kind: 'website', target: 'api.example.com', reason: 'Gets the rates.' }] } });
    expect((await h.runToGate()).status).toBe('awaiting_approval');
    await h.approve();
    await h.settledPhases(h.execution.id);
    const reads = (h.safeguard as FakeSafeguard).calls;
    // One reading when the script is written alone, and one when its test joins it. Nothing after that.
    expect(reads.map((files) => files.map(({ path }) => path).sort())).toEqual([['main.py'], ['main.py', 'test_main.py']]);
    expect(started(h)).toEqual(['-m', '-m', 'main.py']);
    const version = h.repos.versions.findFinal(h.execution.id)!;
    expect([JSON.parse(version.access!), version.accessRulesVersion]).toEqual([[entry], ACCESS_RULES_VERSION]);
    const changed = h.repos.versions.listFiles([version.id]).map(({ path, content }) => ({ path, content: `${content}#` }));
    await h.remembering.check(changed, new AbortController().signal);
    expect(reads).toHaveLength(3);
  });
});
