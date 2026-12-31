// FEAT-118 across services, asserted on stored rows and on what the raw runner
// was asked to start.
import { afterEach, describe, expect, it } from 'vitest';
import type { FakeAgentStep } from '../agent/testing/fake-agent-provider';
import type { FakePythonRunner } from '../execution/testing/fake-python-runner';
import { blockText } from '../safeguard/testing/fake-safeguard';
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
    const atHandOff: (string | undefined)[][] = [];
    const h = await harness({
      safeguard: (files, call) => { if (call === 2) atHandOff.push(started(h)); return (blockText('import subprocess') as (f: typeof files, c: number) => object)(files, call); },
      steps: (upload) => { const input = upload!.storedFilename; return [writeSteps(input)[0]!, bad, RUN_TESTS, ...writeSteps(input), RUN_TESTS, finalizeStep(input)]; },
    });
    expect((await h.runToGate()).status).toBe('awaiting_approval');
    expect(h.repos.attempts.listByExecution(h.execution.id).map(({ status }) => status)).toEqual(['blocked', 'passed']);
    // Generation started Python once, for the repaired attempt; verification reruns the tests.
    expect(atHandOff).toEqual([['-m']]);
    expect(started(h)).toEqual(['-m', '-m']);
  });

  it('refuses to start a run that was waiting for approval on an older, seven-check pass', async () => {
    const rule = { active: false };
    const h = await harness({ safeguard: () => (rule.active ? { findings: [{ path: 'main.py', line: 1, column: 1, rule: 'network_access', name: 'socket' }] } : {}) });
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
});
