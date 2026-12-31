import { describe, expect, it } from 'vitest';
import { Value } from '@sinclair/typebox/value';
import { EvidenceTableSchema, MAX_EVIDENCE_COLUMN_NAMES, compareTable, describeInputs, filledTables, resolveColumnNames, type CountedTable, type InputTable } from '../../index';

/** An input table with these headings, named the way the profiler names them. */
function input(headings: readonly string[], over: Partial<InputTable['table']> = {}): InputTable {
  const names = resolveColumnNames(headings, headings.length).names;
  return { label: 'sales.csv', table: { sheetName: null, isHidden: false, rowCount: 10, rowCountExact: true, columnCount: headings.length, hasHeader: true, columns: names.map((name, position) => ({ position, ...name })) as InputTable['table']['columns'], ...over } };
}
const counted = (header: readonly string[] | null, over: Partial<CountedTable> = {}): CountedTable => ({ sheetName: null, header, firstRow: null, rowCount: 8, rowCountExact: true, columnCount: header?.length ?? 2, ...over });
const none = { count: 0, names: [] };

describe('compareTable with one input table', () => {
  it.each<[string, readonly string[], unknown]>([
    ['the same columns in another order', ['total', 'region'], { added: none, removed: none }],
    ['an added column', ['region', 'total', 'days'], { added: { count: 1, names: ['days'] }, removed: none }],
    ['a column that is not there', ['region'], { added: none, removed: { count: 1, names: ['total'] } }],
    ['both', ['region', 'days'], { added: { count: 1, names: ['days'] }, removed: { count: 1, names: ['total'] } }],
    ['a name that differs only in outer spaces', [' region ', 'total'], { added: none, removed: none }],
    ['a name that differs in case', ['Region', 'total'], { added: { count: 1, names: ['Region'] }, removed: { count: 1, names: ['region'] } }],
  ])('reports %s', (_name, header, columns) => {
    const table = compareTable(counted(header), [input(['region', 'total'])]);
    expect(table).toMatchObject({ rowCount: 8, headings: 'detected', columns });
    expect(Value.Check(EvidenceTableSchema, table)).toBe(true);
  });

  it('knows a repeated or blank heading by the profiler\'s name and by pandas\' name', () => {
    const inputs = [input(['total', 'total', ''])];
    for (const header of [['total', 'total', ''], ['total', 'total.1', 'Unnamed: 2'], ['total', 'total_2', 'column_3']]) expect(compareTable(counted(header), inputs).columns).toEqual({ added: none, removed: none });
    expect(compareTable(counted(['total']), inputs).columns?.removed).toEqual({ count: 2, names: ['total', 'column_3'] });
  });

  it('keeps the full count and 50 names for 51 added columns, and shortens a very long name', () => {
    const { added } = compareTable(counted(['region', 'total', 'y'.repeat(500), ...Array.from({ length: 50 }, (_, index) => `c${index}`)]), [input(['region', 'total'])]).columns!;
    expect(added.count).toBe(51);
    expect(added.names).toHaveLength(MAX_EVIDENCE_COLUMN_NAMES);
    expect(added.names[0]!.length).toBeLessThanOrEqual(200);
  });
});

describe('compareTable with other inputs', () => {
  it('reports only columns found in no table when there are several', () => {
    expect(compareTable(counted(['region', 'city', 'days']), [input(['region']), input(['city', 'zip'])]).columns).toEqual({ added: { count: 1, names: ['days'] }, removed: null });
  });
  it('does not count an empty second sheet as a table, and does count a hidden one', () => {
    expect(compareTable(counted(['region']), [input(['region']), input([], { rowCount: 0 })]).columns?.removed).toEqual(none);
    expect(compareTable(counted(['region']), [input(['region']), input(['city'], { isHidden: true })]).columns?.removed).toBeNull();
  });
  it.each<[string, InputTable[]]>([['no input rows', [input(['region'], { rowCount: 0 })]], ['no inputs', []], ['an input without headings', [input(['region'], { hasHeader: false })]]])('compares no columns with %s', (_name, inputs) => {
    expect(compareTable(counted(['region']), inputs)).toMatchObject({ headings: 'detected', columns: null });
  });
});

describe('compareTable headings', () => {
  const row = (cells: readonly string[], isText = true) => ({ cells, isText });
  const inputs = [input(['region', 'total'])];
  it.each<[string, Partial<CountedTable>, object]>([
    ['a first row that is half input column names', { firstRow: row(['region', 'sum']), rowCount: 4 }, { headings: 'matched', rowCount: 3, columns: { added: { count: 1, names: ['sum'] }, removed: { count: 1, names: ['total'] } } }],
    ['a first row that is not', { firstRow: row(['North', 'South', 'region']), rowCount: 4 }, { headings: 'unknown', rowCount: 4, columns: null }],
    ['only one row, of words', { firstRow: row(['a', 'b']), rowCount: 1 }, { headings: 'detected', rowCount: 0 }],
    ['only one row, with a number', { firstRow: row(['a', '1'], false), rowCount: 1 }, { headings: 'unknown', rowCount: 1 }],
    ['one row counted before a limit', { firstRow: row(['a', 'b']), rowCount: 1, rowCountExact: false }, { headings: 'unknown', rowCount: 1 }],
    ['nothing at all', { rowCount: 0, columnCount: 0 }, { headings: 'unknown', rowCount: 0, columns: null }],
  ])('reads %s', (_name, over, expected) => {
    expect(compareTable(counted(null, over), inputs)).toMatchObject(expected);
  });
  it('reads a header without rows as an empty table', () => {
    expect(compareTable(counted(['region', 'total'], { rowCount: 0 }), inputs)).toMatchObject({ rowCount: 0, headings: 'detected', columns: { added: none, removed: none } });
  });
});

it('describes inputs without their columns, and finds the tables with rows', () => {
  const facts = describeInputs([input(['region'], { sheetName: 'Q1', isHidden: true }), input([], { rowCount: 0 })]);
  expect(facts[0]).toEqual({ label: 'sales.csv', sheetName: 'Q1', isHidden: true, rowCount: 10, rowCountExact: true, columnCount: 1 });
  expect(filledTables(facts)).toEqual([facts[0]]);
});
