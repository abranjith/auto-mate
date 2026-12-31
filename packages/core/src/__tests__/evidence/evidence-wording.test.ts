import { describe, expect, it } from 'vitest';
import { EVIDENCE_LIMIT_NOTE, EVIDENCE_NOT_RECORDED, EVIDENCE_NO_TABLES, EVIDENCE_REASONS, EVIDENCE_STATUSES, describeColumns, describeEmptyTable, describeEvidenceGap, describeInputTable, describeOutputState, describeRows, type EvidenceInput, type EvidenceTable } from '../../index';

const input = (over: Partial<EvidenceInput> = {}): EvidenceInput => ({ label: 'sales.csv', sheetName: null, isHidden: false, rowCount: 1204, rowCountExact: true, columnCount: 2, ...over });
const table = (over: Partial<EvidenceTable> = {}): EvidenceTable => ({ sheetName: null, rowCount: 1180, rowCountExact: true, columnCount: 2, headings: 'detected', columns: { added: { count: 0, names: [] }, removed: { count: 0, names: [] } }, ...over });

describe('describeRows', () => {
  it.each<[string, EvidenceTable, EvidenceInput, object]>([
    ['fewer', table(), input(), { before: '1,204', after: '1,180 rows', spoken: '1,204 rows in your file, 1,180 rows in this one.', difference: '24 fewer than your file.' }],
    ['more', table({ rowCount: 1205 }), input(), { difference: '1 more than your file.' }],
    ['equal', table({ rowCount: 1204 }), input(), { difference: 'The same number of rows as your file.' }],
    ['one', table({ rowCount: 1 }), input({ rowCount: 1 }), { after: '1 row', spoken: '1 row in your file, 1 row in this one.' }],
    ['an output that was not counted to the end', table({ rowCountExact: false }), input(), { after: 'at least 1,180 rows', difference: null }],
    ['an input that was not counted to the end', table(), input({ rowCountExact: false }), { before: 'at least 1,204', spoken: 'At least 1,204 rows in your file, 1,180 rows in this one.', difference: null }],
  ])('says %s', (_name, output, given, expected) => { expect(describeRows(output, [given])).toMatchObject(expected); });

  it('subtracts nothing with several inputs or none', () => {
    for (const inputs of [[input(), input()], []]) expect(describeRows(table(), inputs)).toEqual({ before: null, after: '1,180 rows', spoken: 'This result has 1,180 rows.', difference: null });
    expect(describeRows(table(), [input(), input({ rowCount: 0 })]).before).toBe('1,204');
  });
});

describe('describeColumns', () => {
  const change = (count: number, names: string[] = []) => ({ count, names });
  it.each<[string, EvidenceTable['columns'], object[]]>([
    ['the same columns', { added: change(0), removed: change(0) }, [{ text: 'Same columns.', names: [], more: 0 }]],
    ['one added', { added: change(1, ['days']), removed: change(0) }, [{ text: 'Added column:', names: ['days'], more: 0 }]],
    ['both, with names left out', { added: change(51, ['a']), removed: change(2, ['x', 'y']) }, [{ text: 'Added 51 columns:', names: ['a'], more: 50 }, { text: '2 columns not in this result:', names: ['x', 'y'], more: 0 }]],
    ['one not there', { added: change(0), removed: change(1, ['x']) }, [{ text: 'Column not in this result:', names: ['x'], more: 0 }]],
    ['several inputs, nothing new', { added: change(0), removed: null }, [{ text: 'All of its columns are in your files.', names: [], more: 0 }]],
    ['no comparison', null, [{ text: 'Its columns could not be compared with your data.', names: [], more: 0 }]],
  ])('describes %s', (_name, columns, expected) => { expect(describeColumns(table({ columns }))).toEqual(expected); });
});

it('names an input table, its sheet, and that it is hidden', () => {
  expect(describeInputTable(input())).toBe('sales.csv: 1,204 rows');
  expect(describeInputTable(input({ sheetName: 'Q1', isHidden: true, rowCountExact: false }))).toBe('sales.csv, sheet “Q1” (hidden): at least 1,204 rows');
});

it('points out an empty table without calling it wrong, and only when the count is exact', () => {
  expect(describeEmptyTable('w.csv', table({ rowCount: 0 }))).toEqual({ headline: 'w.csv has no rows.', detail: 'It has column headings but nothing under them. That can be right, if nothing matched what you asked for.' });
  expect(describeEmptyTable('w.xlsx', table({ rowCount: 0, sheetName: 'A', headings: 'unknown' }))).toMatchObject({ headline: 'w.xlsx, sheet “A”, has no rows.', detail: expect.stringMatching(/^There is nothing in it\./) });
  expect(describeEmptyTable('w.csv', table({ rowCount: 0, rowCountExact: false }))).toBeNull();
  expect(describeEmptyTable('w.csv', table({ rowCount: 1 }))).toBeNull();
});

it('never says why a number changed, or that a result is right', () => {
  const states = ['measured', 'not_a_table', 'unreadable', 'not_reached'] as const;
  const gaps = EVIDENCE_STATUSES.flatMap((status) => EVIDENCE_REASONS.map((reason) => describeEvidenceGap({ status, reason })));
  const tables = [table(), table({ rowCount: 0 }), table({ rowCount: 9999 }), table({ columns: null }), table({ columns: { added: { count: 2, names: [] }, removed: { count: 2, names: [] } } })];
  const sentences = [EVIDENCE_LIMIT_NOTE, EVIDENCE_NOT_RECORDED, EVIDENCE_NO_TABLES, ...gaps, ...states.map(describeOutputState), ...tables.flatMap((item) => [...Object.values(describeRows(item, [input()])), ...describeColumns(item).map(({ text }) => text), ...Object.values(describeEmptyTable('a.csv', item) ?? {})])].filter((value) => value !== null);
  expect(sentences.length).toBeGreaterThan(25);
  for (const sentence of sentences) expect(sentence).not.toMatch(/\b(dropped|lost|correct|verified|valid|removed)\b/i);
  expect(describeEvidenceGap({ status: 'measured', reason: null })).toBeNull();
  expect(new Set(gaps.filter(Boolean)).size).toBe(4);
  expect(states.map((state) => describeOutputState(state) === null)).toEqual([true, true, false, false]);
});
