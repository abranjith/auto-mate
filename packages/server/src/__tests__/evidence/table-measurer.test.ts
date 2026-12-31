import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createReadStream, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { resolveColumnNames, type InputTable } from '@automate/core';
import { TableMeasurer, type TableMeasurerDependencies } from '../../evidence/table-measurer';
import { writeStreamingWorkbook, type FixtureSheet } from '../support/workbook-fixtures';

let root: string;
beforeAll(() => { root = mkdtempSync(path.join(tmpdir(), 'automate-measure-')); mkdirSync(path.join(root, 'artifacts/1'), { recursive: true }); });
afterAll(() => rmSync(root, { recursive: true, force: true }));

let next = 1;
/** Write one output and describe it as its artifact row does. */
function csv(text: string) {
  const id = next++;
  writeFileSync(path.join(root, `artifacts/1/${id}.csv`), text);
  return { id, filename: `out-${id}.csv`, filePath: `artifacts/1/${id}.csv`, type: 'csv' };
}
async function xlsx(sheets: readonly FixtureSheet[]) {
  const id = next++;
  await writeStreamingWorkbook(path.join(root, `artifacts/1/${id}.xlsx`), sheets);
  return { id, filename: `out-${id}.xlsx`, filePath: `artifacts/1/${id}.xlsx`, type: 'xlsx' };
}
const rows = (count: number) => `region,total\n${Array.from({ length: count }, (_, index) => `North,${index}`).join('\n')}\n`;
function input(headings: readonly string[]): InputTable {
  const columns = resolveColumnNames(headings, headings.length).names.map((name, position) => ({ position, ...name })) as InputTable['table']['columns'];
  return { label: 'sales.csv', table: { sheetName: null, isHidden: false, rowCount: 3, rowCountExact: true, columnCount: headings.length, hasHeader: true, columns } };
}
function measure(artifacts: Parameters<TableMeasurer['measure']>[0]['artifacts'], over: { limits?: Partial<TableMeasurerDependencies['limits']>; signal?: AbortSignal; inputs?: InputTable[] } & Pick<TableMeasurerDependencies, 'deadline' | 'openStream'> = {}) {
  const { limits, signal, inputs, ...seams } = over;
  return new TableMeasurer({ root, limits: { maxRows: 1000, timeoutMs: 30_000, maxSheets: 20, maxInflatedBytes: 1 << 24, ...limits }, ...seams }).measure({ artifacts, inputs: inputs ?? [input(['region', 'total'])], signal: signal ?? new AbortController().signal });
}
/** A CSV stream that never ends, recording how much was read and whether it was closed. */
function endless(onRow: (row: number) => void = () => undefined) {
  const state = { rows: 0, streams: [] as Readable[] };
  const openStream = () => {
    const stream = Readable.from((function* () { yield Buffer.from('region,total\n'); for (;;) { state.rows += 1; onRow(state.rows); yield Buffer.from(`North,${state.rows}\n`); } })());
    state.streams.push(stream);
    return stream;
  };
  return { state, openStream };
}

describe('TableMeasurer counts', () => {
  it('a CSV and a two-sheet workbook, and leaves other files alone', async () => {
    const book = await xlsx([{ name: 'North', rows: [['region', 'total'], ['a', 1], ['b', 2]] }, { name: 'South', rows: [['region', 'days'], ['c', 3]] }]);
    const result = await measure([csv(rows(3)), book, { id: 900, filename: 'chart.png', filePath: 'artifacts/1/none.png', type: 'image' }]);
    expect(result).toMatchObject({ status: 'measured', reason: null });
    expect(result.outputs[0]).toMatchObject({ state: 'measured', tables: [{ sheetName: null, rowCount: 3, rowCountExact: true, columnCount: 2, headings: 'detected' }] });
    expect(result.outputs[1]).toMatchObject({ state: 'measured', tables: [{ sheetName: 'North', rowCount: 2 }, { sheetName: 'South', rowCount: 1, columns: { added: { names: ['days'] }, removed: { names: ['total'] } } }] });
    expect(result.outputs[2]).toEqual({ artifactId: 900, filename: 'chart.png', state: 'not_a_table', tables: [] });
  });

  it('headings without rows, in both formats, as zero rows with known columns', async () => {
    const { outputs } = await measure([csv('region,total\n'), await xlsx([{ name: 'S', rows: [['region', 'total']] }])]);
    for (const { tables } of outputs) expect(tables[0]).toMatchObject({ rowCount: 0, rowCountExact: true, columnCount: 2, columns: { added: { count: 0 }, removed: { count: 0 } } });
  });

  it.each<[string, string, object]>([
    ['a zero-byte file', '', { rowCount: 0, columnCount: 0, headings: 'unknown', rowCountExact: true }],
    ['blank rows', 'region,total\nNorth,1\n\n,\nSouth,2\n', { rowCount: 2 }],
    ['semicolons', 'region;total\nNorth;1\nSouth;2\n', { rowCount: 2, columnCount: 2 }],
    ['data without headings', '1,2\n3,4\n', { rowCount: 2, columnCount: 2, headings: 'unknown', columns: null }],
  ])('handles %s', async (_name, text, table) => {
    const result = await measure([csv(text)]);
    expect(result.status).toBe('measured');
    expect(result.outputs[0]).toMatchObject({ state: 'measured', tables: [table] });
  });
});

describe('TableMeasurer limits', () => {
  it('reports a minimum at the row limit, and exactly the limit as exact', async () => {
    const result = await measure([csv(rows(10))], { limits: { maxRows: 5 } });
    expect(result).toMatchObject({ status: 'partial', reason: 'row_limit', outputs: [{ state: 'measured', tables: [{ rowCount: 5, rowCountExact: false }] }] });
    expect(await measure([csv(rows(5))], { limits: { maxRows: 5 } })).toMatchObject({ status: 'measured', outputs: [{ tables: [{ rowCount: 5, rowCountExact: true }] }] });
  });

  it('shares one budget between files', async () => {
    const result = await measure([csv(rows(3)), csv(rows(4)), csv(rows(1))], { limits: { maxRows: 5 } });
    expect(result.outputs.map(({ state, tables }) => [state, tables[0]?.rowCount, tables[0]?.rowCountExact])).toEqual([['measured', 3, true], ['measured', 2, false], ['not_reached', undefined, undefined]]);
    expect(await measure([csv(rows(5)), csv(rows(1))], { limits: { maxRows: 5 } })).toMatchObject({ status: 'partial', reason: 'row_limit', outputs: [{ state: 'measured' }, { state: 'not_reached' }] });
  });

  it('does not read a file over the limit to its end, and closes it', async () => {
    const { state, openStream } = endless();
    expect(await measure([csv(rows(1))], { limits: { maxRows: 5 }, openStream })).toMatchObject({ reason: 'row_limit' });
    expect(state.streams.map(({ destroyed }) => destroyed)).toEqual([true]);
  });

  it('keeps what it counted when the time is up, and does not open the next file', async () => {
    const time = new AbortController();
    const { state, openStream } = endless((row) => { if (row === 200) time.abort(new Error('time')); });
    let cleared = 0;
    const result = await measure([csv(rows(1)), csv(rows(1))], { limits: { maxRows: 1e9 }, openStream, deadline: () => ({ signal: time.signal, clear: () => { cleared += 1; } }) });
    expect(result).toMatchObject({ status: 'partial', reason: 'time_limit', outputs: [{ state: 'measured', tables: [{ rowCountExact: false }] }, { state: 'not_reached' }] });
    expect(state.streams.map(({ destroyed }) => destroyed)).toEqual([true]);
    expect(cleared).toBe(1);
  });

  it('says so when a workbook has more sheets than are read', async () => {
    const sheet = (name: string): FixtureSheet => ({ name, rows: [['region', 'total'], ['a', 1]] });
    expect(await measure([await xlsx([sheet('A'), sheet('B')])], { limits: { maxSheets: 1 } })).toMatchObject({ status: 'partial', reason: 'row_limit', outputs: [{ tables: [{ sheetName: 'A' }] }] });
  });
});

describe('TableMeasurer failures', () => {
  it('reports a damaged and a missing file, and still counts the others', async () => {
    const damaged = await xlsx([{ name: 'S', rows: [['a', 'b'], ['c', 1]] }]);
    writeFileSync(path.join(root, damaged.filePath), 'not a workbook');
    const gone = { id: 901, filename: 'gone.csv', filePath: 'artifacts/1/gone.csv', type: 'csv' };
    const result = await measure([damaged, gone, { ...gone, id: 902, filePath: 'artifacts/1/gone.xlsx', type: 'xlsx' }, csv(rows(2))]);
    expect(result).toMatchObject({ status: 'partial', reason: 'unreadable_file' });
    expect(result.outputs.map(({ state }) => state)).toEqual(['unreadable', 'unreadable', 'unreadable', 'measured']);
    expect(await measure([gone])).toMatchObject({ status: 'unavailable', reason: 'unreadable_file' });
  });

  it('never leaves the data root', async () => {
    expect((await measure([{ id: 903, filename: 'x.csv', filePath: '../x.csv', type: 'csv' }])).outputs[0]!.state).toBe('unreadable');
  });

  it('stops for the person, during a CSV and a workbook, and closes the file', async () => {
    const stop = new AbortController();
    const { state, openStream } = endless((row) => { if (row === 200) stop.abort(new Error('stopped')); });
    await expect(measure([csv(rows(1))], { limits: { maxRows: 1e9 }, signal: stop.signal, openStream })).rejects.toThrow('stopped');
    expect(state.streams[0]!.destroyed).toBe(true);

    const second = new AbortController();
    const opened: Readable[] = [];
    const book = await xlsx([{ name: 'S', rows: [['region', 'total'], ['a', 1]] }]);
    const open = (file: string) => { const stream = createReadStream(file, { highWaterMark: 64 }); opened.push(stream); stream.once('data', () => second.abort(new Error('stopped'))); return stream; };
    await expect(measure([book], { signal: second.signal, openStream: open })).rejects.toThrow('stopped');
    expect(opened[0]!.destroyed).toBe(true);
  });
});
