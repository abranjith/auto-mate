import { Value } from '@sinclair/typebox/value';
import { FinalizeScriptArgsSchema, type AccessEntry } from '@automate/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createGenerationHarness, finalizeStep, writeSteps, MAIN_PY, type GenerationHarness, type HarnessOptions } from '../../support/generation-harness';
import { MONTHS, TOTAL_ROW, scriptReading } from '../../support/settings-fixture';
import { FakeSafeguard } from '../../../safeguard/testing/fake-safeguard';
import type { FakeAgentStep } from '../../../agent/testing/fake-agent-provider';

const harnesses: GenerationHarness[] = [];
afterEach(async () => { await Promise.all(harnesses.splice(0).map((harness) => harness.dispose())); });
async function run(options: HarnessOptions) {
  const harness = await createGenerationHarness(options);
  harnesses.push(harness);
  const row = await harness.run();
  const results = harness.provider.sessions[0]!.toolResults.filter(({ tool }) => tool === 'finalize_script');
  return { harness, row, results };
}
const RUN: FakeAgentStep = { call: { tool: 'run_tests', args: {} } };
const FAILED = { result: { outcome: 'failed' as const, exitCode: 1, stdout: '1 failed, 2 passed in 0.1s' } };
const details = (output: unknown) => (output as { details: Record<string, unknown> }).details;
const text = (output: unknown) => (output as { content: { text: string }[] }).content[0]!.text;
const finalCount = (harness: GenerationHarness) => (harness.store.connection.client.prepare('SELECT count(*) AS count FROM code_version WHERE execution_id = ? AND is_final = 1').get(harness.execution.id) as { count: number }).count;

describe('finalize_script', () => {
  it('finalizes the tested version with its contracts and summary, and the run completes', async () => {
    const { harness, row, results } = await run({ steps: (upload) => [...writeSteps(upload!.storedFilename), RUN, finalizeStep(upload!.storedFilename)] });
    const final = harness.repos.versions.findFinal(harness.execution.id)!;
    expect(details(results[0]!.output)).toEqual({ codeVersionId: final.id, digest: final.contentDigest, attempt: 1, testsPassed: true });
    expect(final).toMatchObject({ isFinal: true, entrypoint: 'main.py', summary: 'Totals sales by region.', testsPassed: true });
    expect(JSON.parse(final.declaredInputs!)).toEqual([{ fileRole: harness.upload!.storedFilename, requiredColumns: [{ name: 'region', type: 'string' }] }]);
    expect(JSON.parse(final.declaredOutputs!)).toEqual([{ filename: 'totals.csv', type: 'csv', title: 'Totals', description: 'Sales per region.' }]);
    expect(row.status).toBe('completed');
    expect(finalCount(harness)).toBe(1);
  });

  it('finalizes after a failed attempt and a passing one: exactly one final version', async () => {
    const { harness } = await run({ pythonRuns: [FAILED, {}], steps: (upload) => [...writeSteps(upload!.storedFilename), RUN, ...writeSteps(upload!.storedFilename, `${MAIN_PY}# repaired\n`), RUN, finalizeStep(upload!.storedFilename)] });
    expect(finalCount(harness)).toBe(1);
    expect(harness.repos.versions.findFinal(harness.execution.id)!.attempt).toBe(2);
  });

  it('finalizes after three failed attempts and records tests_passed = 0 — it is not a gate', async () => {
    const { harness, row, results } = await run({ pythonRuns: [FAILED, FAILED, FAILED], steps: (upload) => [...Array.from({ length: 3 }, (_, index) => [...writeSteps(upload!.storedFilename, `${MAIN_PY}# ${index}\n`), RUN]).flat(), RUN, finalizeStep(upload!.storedFilename)] });
    expect(results[0]!.isError).toBe(false);
    expect(harness.repos.versions.findFinal(harness.execution.id)).toMatchObject({ attempt: 3, testsPassed: false, isFinal: true });
    expect(row).toMatchObject({ status: 'failed', errorCode: 'GENERATION_ATTEMPTS_EXHAUSTED' });
    expect(harness.transcript().filter(({ type }) => type === 'generation_settled')).toMatchObject([{ outcome: 'exhausted', codeVersionId: expect.any(Number) }]);
  });

  it.each([
    ['two statements, trimmed, without the blank one', { assumptions: [' Rows without a region are left out. ', '  ', 'Amounts are in euros.'] }, '["Rows without a region are left out.","Amounts are in euros."]'],
    ['an empty list, meaning none', { assumptions: [] }, '[]'],
    ['NULL when the field is left out', {}, null],
  ])('stores %s', async (_name, args, stored) => {
    const logLines: string[] = [];
    const { harness } = await run({ logLines, steps: (upload) => [...writeSteps(upload!.storedFilename), finalizeStep(upload!.storedFilename, args)] });
    expect(harness.repos.versions.findFinal(harness.execution.id)!.assumptions).toBe(stored);
    expect(logLines.join('\n')).toContain('code version finalized');
    expect(logLines.join('\n')).not.toMatch(/without a region|in euros/);
  });

  it('allows ten statements of up to 300 characters, and no more', () => {
    const accepts = (assumptions: unknown) => Value.Check(FinalizeScriptArgsSchema, { entrypoint: 'main.py', summary: 's', declaredInputs: [], declaredOutputs: [], assumptions });
    expect(accepts(Array.from({ length: 10 }, () => 'x'.repeat(300)))).toBe(true);
    expect(accepts(Array.from({ length: 11 }, () => 'x'))).toBe(false);
    expect(accepts(['x'.repeat(301)])).toBe(false);
    expect(accepts([''])).toBe(false);
  });

  it('stores the declared settings in their strict form, and logs only how many there are', async () => {
    const logLines: string[] = [];
    const { harness, results } = await run({ logLines, steps: (upload) => [...writeSteps(upload!.storedFilename, scriptReading([MONTHS, TOTAL_ROW])), finalizeStep(upload!.storedFilename, { declaredSettings: [{ ...MONTHS, label: ' Older  than ' }, { ...TOTAL_ROW, min: 1 }] })] });
    expect(results[0]!.isError).toBe(false);
    expect(JSON.parse(harness.repos.versions.findFinal(harness.execution.id)!.declaredSettings!)).toEqual([MONTHS, TOTAL_ROW]);
    expect(logLines.join('\n')).toContain('"settingCount":2');
    expect(logLines.join('\n')).not.toMatch(/Older than|total_row/);
  });

  it.each([['left out', {}], ['an empty list', { declaredSettings: [] }]])('stores NULL when settings are %s', async (_name, args) => {
    const { harness } = await run({ steps: (upload) => [...writeSteps(upload!.storedFilename), finalizeStep(upload!.storedFilename, args)] });
    expect(harness.repos.versions.findFinal(harness.execution.id)).toMatchObject({ isFinal: true, declaredSettings: null });
  });

  it.each<[string, string, readonly unknown[], string]>([
    ['a declaration that is not valid', scriptReading([MONTHS]), [{ ...MONTHS, default: 99 }], 'Setting 1 is not valid: its default is not a value it allows.'],
    ['a setting when nothing reads the variable', MAIN_PY, [MONTHS], 'No script reads "months" from AUTOMATE_SETTINGS.'],
    ['a setting the script does not name', scriptReading([MONTHS]), [MONTHS, TOTAL_ROW], 'No script reads "total_row" from AUTOMATE_SETTINGS.'],
    ['a variable read with nothing declared', scriptReading([MONTHS]), [], 'Declare each setting it reads, or stop reading the variable.'],
  ])('refuses %s, says how to fix it and finalizes nothing', async (_name, script, declaredSettings, hint) => {
    const { harness, results } = await run({ steps: (upload) => [...writeSteps(upload!.storedFilename, script), finalizeStep(upload!.storedFilename, { declaredSettings })] });
    expect(results[0]!.isError).toBe(true);
    expect(text(results[0]!.output)).toContain(hint);
    expect(finalCount(harness)).toBe(0);
  });

  it('does not count a setting that only a test reads', async () => {
    const { results } = await run({ steps: (upload) => [...writeSteps(upload!.storedFilename), { call: { tool: 'write_test', args: { path: 'test_main.py', content: 'import os\n\ndef test_x():\n    os.environ["AUTOMATE_SETTINGS"] = \'{"months": 9}\'\n' } } }, finalizeStep(upload!.storedFilename, { declaredSettings: [MONTHS] })] });
    expect(text(results[0]!.output)).toContain('No script reads "months"');
  });

  it('seals an open draft first and finalizes that version, untested', async () => {
    const { harness, row } = await run({ steps: (upload) => [...writeSteps(upload!.storedFilename), finalizeStep(upload!.storedFilename)] });
    const final = harness.repos.versions.findFinal(harness.execution.id)!;
    expect(final).toMatchObject({ status: 'sealed', attempt: 1, testsPassed: null, isFinal: true });
    expect(harness.transcript().some(({ type }) => type === 'code_version_sealed')).toBe(true);
    expect(row.status).toBe('completed');
    expect(harness.transcript().find(({ type }) => type === 'generation_settled')).toMatchObject({ outcome: 'finalized', summary: expect.stringContaining('which was never tested') });
  });

  it.each([
    ['test_main.py', 'reserved for tests'],
    ['missing.py', 'is not a script in attempt 1. Scripts in it: main.py'],
  ])('refuses the entrypoint %j with an actionable error and finalizes nothing', async (entrypoint, hint) => {
    const { harness, results } = await run({ steps: (upload) => [...writeSteps(upload!.storedFilename), RUN, finalizeStep(upload!.storedFilename, { entrypoint })] });
    expect(results[0]!.isError).toBe(true);
    expect(text(results[0]!.output)).toContain(hint);
    expect(finalCount(harness)).toBe(0);
  });

  it('rejects a declared output type outside the artifact list at the parameter schema', async () => {
    const { results, harness } = await run({ steps: (upload) => [...writeSteps(upload!.storedFilename), RUN, finalizeStep(upload!.storedFilename, { declaredOutputs: [{ filename: 'x.svg', type: 'svg', title: 'X', description: '' }] })] });
    expect(results[0]!.isError).toBe(true);
    expect(finalCount(harness)).toBe(0);
  });

  it('refuses a declared input column no attached file has, naming it and the columns that exist', async () => {
    const { results, harness } = await run({ steps: (upload) => [...writeSteps(upload!.storedFilename), RUN, finalizeStep(upload!.storedFilename, { declaredInputs: [{ fileRole: upload!.storedFilename, requiredColumns: [{ name: 'regoin', type: 'string' }] }] })] });
    expect(results[0]!.isError).toBe(true);
    expect(text(results[0]!.output)).toBe('Declared input column "regoin" is not in any attached file. Columns that exist: "order_id", "region", "amount", "ref".');
    expect(finalCount(harness)).toBe(0);
  });

  it('refuses a second finalization and leaves the first intact', async () => {
    const { results, harness } = await run({ steps: (upload) => [...writeSteps(upload!.storedFilename), RUN, finalizeStep(upload!.storedFilename), finalizeStep(upload!.storedFilename, { summary: 'Something else.' })] });
    expect(results.map(({ isError }) => isError)).toEqual([false, true]);
    expect(text(results[1]!.output)).toContain('cannot be finalized twice');
    expect(harness.repos.versions.findFinal(harness.execution.id)!.summary).toBe('Totals sales by region.');
  });

  it('refuses when nothing has been written yet', async () => {
    const { results } = await run({ steps: (upload) => [finalizeStep(upload!.storedFilename)] });
    expect(text(results[0]!.output)).toContain('no version to finalize yet');
  });

  it('carries the version id and digest in generation_settled, never the code; a hostile summary is stored verbatim', async () => {
    const hostile = '<script>alert(1)</script> totals';
    const { harness } = await run({ steps: (upload) => [...writeSteps(upload!.storedFilename), RUN, finalizeStep(upload!.storedFilename, { summary: hostile })] });
    const final = harness.repos.versions.findFinal(harness.execution.id)!;
    expect(final.summary).toBe(hostile);
    const settled = harness.transcript().find(({ type }) => type === 'generation_settled');
    expect(settled).toMatchObject({ outcome: 'finalized', codeVersionId: final.id, digest: final.contentDigest });
    expect(JSON.stringify(settled)).not.toContain('pandas');
  });
});

describe('finalize_script and what the code uses', () => {
  const SITE: AccessEntry = { kind: 'website', target: 'api.example.com', actions: ['gets'], places: [{ path: 'main.py', line: 3 }] };
  const GIT: AccessEntry = { kind: 'program', target: 'git', actions: ['starts'], places: [] };
  const why = (entry: AccessEntry, reason = 'Gets the rates.') => ({ kind: entry.kind, target: entry.target, reason });
  const using = (access: readonly AccessEntry[], ...tries: (readonly object[] | undefined)[]) => run({ safeguard: new FakeSafeguard(() => ({ access })), steps: (upload) => [...writeSteps(upload!.storedFilename), RUN, ...tries.map((given) => finalizeStep(upload!.storedFilename, given ? { access: given } : {}))] });

  it('returns each missing reason to the AI, and stores them once all are given', async () => {
    const { harness, results } = await using([SITE, GIT], undefined, [why(SITE)], [why(SITE), why(GIT, 'Reads the history.')]);
    expect(results.map(({ isError }) => isError)).toEqual([true, true, false]);
    expect(text(results[0]!.output)).toContain('The script uses website "api.example.com", program "git".');
    expect(text(results[1]!.output)).toContain('The script uses program "git".');
    const final = harness.repos.versions.findFinal(harness.execution.id)!;
    expect(JSON.parse(final.accessReasons!)).toEqual([why(SITE), why(GIT, 'Reads the history.')]);
    expect(JSON.parse(final.access!)).toEqual([SITE, GIT]);
  });

  it('refuses a reason for something the code does not use', async () => {
    const { harness, results } = await using([], [why(SITE)]);
    expect(text(results[0]!.output)).toContain('access explains website "api.example.com", but the script does not use it. Leave it out.');
    expect(finalCount(harness)).toBe(0);
  });

  it('asks for nothing when the code uses only its own files', async () => {
    const { results } = await using([], undefined);
    expect(results[0]!.isError).toBe(false);
  });

  it('leaves code that must be rewritten to the checks, and never logs a site or a reason', async () => {
    const logLines: string[] = [];
    const { results } = await run({ logLines, safeguard: new FakeSafeguard(() => ({ access: [SITE], findings: [{ path: 'main.py', line: 1, column: 1, rule: 'hidden_route', name: 'getattr' }] })), steps: (upload) => [...writeSteps(upload!.storedFilename), RUN, finalizeStep(upload!.storedFilename)] });
    expect(results[0]!.isError).toBe(false);
    await run({ logLines, safeguard: new FakeSafeguard(() => ({ access: [SITE] })), steps: (upload) => [...writeSteps(upload!.storedFilename), RUN, finalizeStep(upload!.storedFilename, { access: [why(SITE)] })] });
    expect(logLines.join('\n')).not.toMatch(/api\.example\.com|Gets the rates/);
  });
});
