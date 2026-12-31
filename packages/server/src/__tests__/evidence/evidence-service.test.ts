// FEAT-117 TASK-008 through the real run leg: stored rows, not return values.
import { afterEach, describe, expect, it } from 'vitest';
import { readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { FakePythonRun } from '../../execution/testing/fake-python-runner';
import { createVerificationHarness, type VerificationHarness, type VerificationHarnessOptions } from '../support/verification-harness';

const harnesses: VerificationHarness[] = [];
afterEach(async () => { await Promise.all(harnesses.splice(0).map((h) => h.dispose())); });

const file = (name: string, text: string) => ({ name, bytes: Buffer.from(text), format: 'csv' as const });
const SALES = file('zebra-sales.csv', 'region,secretcolumn\nNorth,1\nSouth,2\nEast,3\n');
/** A run that writes these files and declares them. */
const writes = (outputs: Record<string, string>, type = 'csv'): FakePythonRun => ({ onRun: (request) => {
  const out = request.env.AUTOMATE_OUTPUT_DIR!;
  for (const [name, text] of Object.entries(outputs)) writeFileSync(path.join(out, name), text);
  writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({ artifacts: Object.keys(outputs).map((filename) => ({ filename, type, title: filename, description: '' })) }));
} });

/** Generate, approve, and run once; the third Python run is the real one. */
async function ran(run: FakePythonRun, options: VerificationHarnessOptions = {}) {
  const h = await createVerificationHarness({ files: [SALES], onApproved: () => undefined, pythonRuns: [{}, {}, run], ...options });
  harnesses.push(h);
  await h.runToGate();
  await h.approve();
  await h.scriptRun.run(h.execution.id, new AbortController().signal);
  return { h, status: h.repos.executions.getById(h.execution.id)?.status, evidence: h.repos.evidence.getByExecution(h.execution.id) };
}

describe('EvidenceService after a succeeded run', () => {
  it('stores rows and column changes against the original file, even when the script overwrote its copy', async () => {
    const run = writes({ 'totals.csv': 'region,days\nNorth,1\nSouth,2\n' });
    const { status, evidence } = await ran({ onRun: (request) => {
      const input = request.env.AUTOMATE_INPUT_DIR!;
      for (const name of readdirSync(input)) writeFileSync(path.join(input, name), 'other\n1\n');
      run.onRun!(request);
    } });
    expect(status).toBe('awaiting_review');
    expect(evidence).toEqual({ status: 'measured', reason: null, facts: { version: 1,
      inputs: [{ label: 'zebra-sales.csv', sheetName: null, isHidden: false, rowCount: 3, rowCountExact: true, columnCount: 2 }],
      outputs: [{ artifactId: expect.any(Number), filename: 'totals.csv', state: 'measured', tables: [{ sheetName: null, rowCount: 2, rowCountExact: true, columnCount: 2, headings: 'detected', columns: { added: { count: 1, names: ['days'] }, removed: { count: 1, names: ['secretcolumn'] } } }] }] } });
  });

  it('stores an empty result as zero rows', async () => {
    expect((await ran(writes({ 'totals.csv': 'region,secretcolumn\n' }))).evidence).toMatchObject({ status: 'measured', facts: { outputs: [{ tables: [{ rowCount: 0 }] }] } });
  });

  it('claims no missing columns when there were several files', async () => {
    const { evidence } = await ran(writes({ 'totals.csv': 'region,days\nNorth,1\n' }), { files: [SALES, file('b.csv', 'city,zip\nX,1\nY,2\n')] });
    expect(evidence?.facts.inputs.map(({ label }) => label)).toEqual(['zebra-sales.csv', 'b.csv']);
    expect(evidence?.facts.outputs[0]?.tables[0]?.columns).toEqual({ added: { count: 1, names: ['days'] }, removed: null });
  });

  it('is measured, with nothing counted, when no output is a table', async () => {
    expect((await ran(writes({ 'totals.txt': 'hello' }, 'text'))).evidence).toMatchObject({ status: 'measured', reason: null, facts: { outputs: [{ state: 'not_a_table', tables: [] }] } });
  });

  it('stores a partial measurement as the measurer reports it', async () => {
    const { status, evidence } = await ran(writes({ 'totals.csv': 'a,b\n1,2\n' }), { evidence: (deps) => ({ ...deps, measurer: { measure: async () => ({ status: 'partial', reason: 'time_limit', outputs: [] }) } }) });
    expect([status, evidence?.status, evidence?.reason]).toEqual(['awaiting_review', 'partial', 'time_limit']);
  });
});

describe('EvidenceService never decides the outcome', () => {
  const RUN = writes({ 'totals.csv': 'region,x\nNorth,1\n' });
  it('stores `internal` when measuring throws, and still asks for the review', async () => {
    const { status, evidence } = await ran(RUN, { evidence: (deps) => ({ ...deps, measurer: { measure: () => Promise.reject(new Error('boom')) } }) });
    expect([status, evidence?.status, evidence?.reason]).toEqual(['awaiting_review', 'unavailable', 'internal']);
  });
  it('still asks for the review when nothing can be saved', async () => {
    const { status, evidence } = await ran(RUN, { evidence: (deps) => ({ ...deps, evidence: { record: () => { throw new Error('disk full'); } } }) });
    expect([status, evidence]).toEqual(['awaiting_review', undefined]);
  });
  it.each<[string, FakePythonRun]>([['failed', { result: { outcome: 'failed', exitCode: 1 } }], ['timed-out', { result: { outcome: 'timed_out', exitCode: null } }], ['aborted', { result: { outcome: 'aborted', exitCode: null } }]])('stores nothing for a %s run', async (_name, run) => {
    const { status, evidence } = await ran(run);
    expect(status).not.toBe('awaiting_review');
    expect(evidence).toBeUndefined();
  });
  it('reads a damaged row as unavailable', async () => {
    const { h } = await ran(RUN);
    for (const text of ['not json', '{"version":2}']) {
      h.store.connection.client.prepare('UPDATE result_evidence SET evidence_json = ?').run(text);
      expect(h.repos.evidence.getByExecution(h.execution.id)).toEqual({ status: 'unavailable', reason: 'internal', facts: { version: 1, inputs: [], outputs: [] } });
    }
  });
});

it('logs that it measured, and never a filename, a column name, or a count of rows', async () => {
  const logLines: string[] = [];
  await ran(writes({ 'quokka.csv': `region,walrus\n${'North,1\n'.repeat(4321)}` }), { logLines });
  const recorded = logLines.filter((line) => line.includes('result evidence recorded'));
  expect(recorded).toHaveLength(1);
  expect(Object.keys(JSON.parse(recorded[0]!) as object).sort()).toEqual(['durationMs', 'executionId', 'hostname', 'level', 'msg', 'pid', 'reason', 'scriptRunId', 'status', 'time']);
  expect(logLines.join('\n')).not.toMatch(/zebra|quokka|walrus|secretcolumn|4321/);
});
