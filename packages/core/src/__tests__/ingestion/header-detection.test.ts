import { describe, expect, it } from 'vitest';
import { findSheetHeader, isBlankRow, isHeaderRow, resolveColumnNames } from '../../ingestion/header-detection';

describe('isHeaderRow', () => {
  it('accepts distinct text over a typed column', () => {
    expect(isHeaderRow(['id', 'name'], [['1', 'Ada'], ['2', 'Grace']])).toEqual({ isHeader: true, confidence: 1, basis: 'strict' });
  });

  it('rejects a row with an empty cell when fewer than two cells are labelled', () => {
    expect(isHeaderRow(['id', ''], [['1', 'Ada']])).toEqual({ isHeader: false, confidence: 0.5, basis: null });
  });

  it.each([
    ['a blank first heading', ['', 'name', 'amount'], [['0', 'Ada', '1.5'], ['1', 'Bo', '2.5']]],
    ['a repeated heading', ['amount', 'amount', 'city'], [['1', '2', 'Paris'], ['3', '4', 'Oslo']]],
    ['exactly half the headings', ['a', 'b', '', null], [['1', '2', '3', '4']]],
  ])('accepts %s above a typed column, less surely', (_name, header, below) => {
    expect(isHeaderRow(header, below)).toEqual({ isHeader: true, confidence: 0.75, basis: 'typed' });
  });

  it('rejects labels that cover less than half the width', () => {
    expect(isHeaderRow(['a', 'b', '', '', ''], [['1', '2', '3', '4', '5']]).isHeader).toBe(false);
  });

  const people = (count: number) => Array.from({ length: count }, (_, index) => [`Person${'abcdefghijklmnop'[index]}`, `City${'abcdefghijklmnop'[index]}`, `p${'abcdefghijklmnop'[index]}@example.com`]);

  it('finds all-text headings when a column shares a format its label lacks', () => {
    expect(isHeaderRow(['name', 'city', 'email'], people(5))).toEqual({ isHeader: true, confidence: 0.6, basis: 'text' });
    expect(isHeaderRow(['name', 'code'], people(5).map(([name], index) => [name!, `A${index}`])).basis).toBe('text');
  });

  it('asks instead when only four values show the contrast, or the label has the format too', () => {
    expect(isHeaderRow(['name', 'city', 'email'], people(4)).isHeader).toBe(false);
    expect(isHeaderRow(['Al', 'Rome', 'al@example.com'], people(5)).isHeader).toBe(false);
  });

  it('finds all-text headings when a column repeats as categories do', () => {
    const repeated = (count: number) => people(count).map(([name], index) => [name!, index % 2 ? 'North' : 'South']);
    expect(isHeaderRow(['name', 'region'], repeated(10)).basis).toBe('text');
    expect(isHeaderRow(['name', 'region'], repeated(9)).isHeader).toBe(false);
  });

  it('needs at most half of the values to be distinct', () => {
    const rows = (distinct: number) => people(10).map(([name], index) => [name!, `R${'abcdefghij'[index % distinct]}`]);
    expect(isHeaderRow(['name', 'region'], rows(5)).isHeader).toBe(true);
    expect(isHeaderRow(['name', 'region'], rows(6)).isHeader).toBe(false);
  });

  it('rejects a label that appears again in its own column, ignoring case', () => {
    const rows = people(10).map(([name], index) => [name!, index % 2 ? 'North' : 'South']);
    expect(isHeaderRow(['Ada', 'NORTH'], rows).isHeader).toBe(false);
  });

  it('never infers a header for a single text column or a header-only row with a blank', () => {
    expect(isHeaderRow(['email'], people(10).map((row) => [row[2]!])).isHeader).toBe(false);
    expect(isHeaderRow(['id', '', 'city'], []).isHeader).toBe(false);
  });

  it('rejects a text-only table with low confidence, because nothing distinguishes row 0', () => {
    expect(isHeaderRow(['first', 'last'], [['Ada', 'Lovelace']])).toEqual({ isHeader: false, confidence: 0.5, basis: null });
  });

  it('rejects typed cells in row 0 with full confidence', () => {
    expect(isHeaderRow([1, 'x'], [[2, 'y']])).toEqual({ isHeader: false, confidence: 1, basis: null });
    expect(isHeaderRow(['2026-01-02', 'x'], [['2026-01-03', 'y']]).isHeader).toBe(false);
  });

  it('rejects an empty candidate', () => {
    expect(isHeaderRow([], []).isHeader).toBe(false);
  });
});

describe('findSheetHeader', () => {
  it('skips a report title and the blank row under it', () => {
    const rows = [['Q3 Sales Report'], [], ['region', 'amount', 'date'], ['North', 12.5, new Date(Date.UTC(2026, 0, 2))], ['South', 3, new Date(Date.UTC(2026, 0, 3))]];
    expect(findSheetHeader(rows)).toEqual({ headerRowIndex: 2, leadingRowsSkipped: 2, columnOffset: 0, basis: 'strict' });
  });

  it('finds a header that starts in a later column', () => {
    const rows = [[null, null], [null, 'id', 'amount'], [null, 1, 2]];
    expect(findSheetHeader(rows)).toEqual({ headerRowIndex: 1, leadingRowsSkipped: 1, columnOffset: 1, basis: 'strict' });
  });

  it('reports no header for a numeric sheet, skipping only leading blank rows', () => {
    const rows = [[], [null], [1, 2], [3, 4]];
    expect(findSheetHeader(rows)).toEqual({ headerRowIndex: null, leadingRowsSkipped: 2, columnOffset: 0, basis: null });
  });

  it('does not treat a row as a header when the row after it is also text', () => {
    expect(findSheetHeader([['a', 'b'], ['c', 'd']]).headerRowIndex).toBeNull();
  });

  it('uses rows after the scan limit only to see what follows the last candidate', () => {
    const rows = [...Array.from({ length: 9 }, () => []), ['id', 'x'], [1, 2]];
    expect(findSheetHeader(rows).headerRowIndex).toBe(9);
  });

  it('looks no further than the scan limit for candidates', () => {
    const rows = [...Array.from({ length: 10 }, () => []), ['id', 'x'], [1, 2]];
    expect(findSheetHeader(rows).headerRowIndex).toBeNull();
    expect(findSheetHeader(rows, 12).headerRowIndex).toBe(10);
  });

  it('handles an empty sheet', () => {
    expect(findSheetHeader([])).toEqual({ headerRowIndex: null, leadingRowsSkipped: 0, columnOffset: 0, basis: null });
  });

  it('keeps a first column whose heading is blank, as pandas writes above its index', () => {
    expect(findSheetHeader([[null, 'name', 'amount'], [0, 'Ada', 1.5], [1, 'Bo', 2.5]])).toEqual({ headerRowIndex: 0, leadingRowsSkipped: 0, columnOffset: 0, basis: 'strict' });
    expect(findSheetHeader([['', 'name', 'amount'], [0, 'Ada', 1.5]]).columnOffset).toBe(0);
  });

  it('accepts blank and repeated headings above a typed column', () => {
    expect(findSheetHeader([['id', null, 'id'], [1, 'x', 2]])).toMatchObject({ headerRowIndex: 0, basis: 'typed' });
  });

  it('finds the row under a title in an all-text sheet', () => {
    const rows = Array.from({ length: 6 }, (_, index) => [`Person${'abcdef'[index]}`, `p${'abcdef'[index]}@example.com`]);
    expect(findSheetHeader([['Contacts'], [], ['name', 'email'], ...rows])).toEqual({ headerRowIndex: 2, leadingRowsSkipped: 2, columnOffset: 0, basis: 'text' });
  });

  it('prefers a certain header lower down to an uncertain one above it', () => {
    expect(findSheetHeader([['a', null, 'x'], [1, 'b', 'c'], ['id', 'name', 'n'], [1, 'Ada', 2]])).toMatchObject({ headerRowIndex: 2, basis: 'strict' });
  });
});

describe('resolveColumnNames', () => {
  it('renames duplicates and preserves the original header text', () => {
    const { names, renamed } = resolveColumnNames(['amount', 'amount', 'amount'], 3);
    expect(names).toEqual([
      { name: 'amount', originalName: null },
      { name: 'amount_2', originalName: 'amount' },
      { name: 'amount_3', originalName: 'amount' },
    ]);
    expect(renamed).toEqual(['amount_2', 'amount_3']);
  });

  it('synthesizes names for missing header cells and header-less tables', () => {
    expect(resolveColumnNames(null, 3).names.map(({ name }) => name)).toEqual(['column_1', 'column_2', 'column_3']);
    expect(resolveColumnNames(['id', '  '], 3).names.map(({ name }) => name)).toEqual(['id', 'column_2', 'column_3']);
  });

  it('avoids colliding with a real header that looks synthesized', () => {
    const { names } = resolveColumnNames(['column_2', ''], 2);
    expect(names.map(({ name }) => name)).toEqual(['column_2', 'column_2_2']);
    expect(names[1]!.originalName).toBe('');
  });

  it.each([['first', 0], ['middle', 1], ['last', 2]] as const)('marks a blank %s heading as having no heading in the file', (_name, blank) => {
    const header = ['id', 'name', 'city'].map((heading, position) => (position === blank ? '' : heading));
    expect(resolveColumnNames(header, 3).names[blank]).toEqual({ name: `column_${blank + 1}`, originalName: '' });
    expect(resolveColumnNames(header.map((heading) => heading || null), 3).names[blank]!.originalName).toBe('');
  });

  it('keeps a whitespace-only heading exactly, and says nothing about headings when there is no header row', () => {
    expect(resolveColumnNames(['id', '  '], 3).names.slice(1)).toEqual([{ name: 'column_2', originalName: '  ' }, { name: 'column_3', originalName: '' }]);
    expect(resolveColumnNames(null, 2).names.map(({ originalName }) => originalName)).toEqual([null, null]);
  });

  it('keeps names unique when a real heading is called column_2 beside a blank second one', () => {
    expect(resolveColumnNames(['column_2', '', 'x'], 3)).toEqual({ names: [{ name: 'column_2', originalName: null }, { name: 'column_2_2', originalName: '' }, { name: 'x', originalName: null }], renamed: [] });
  });

  it('trims header text', () => {
    expect(resolveColumnNames(['  id '], 1).names[0]).toEqual({ name: 'id', originalName: '  id ' });
  });

  it('keeps the exact heading of a trimmed column without reporting a duplicate', () => {
    expect(resolveColumnNames(['order_date', '\tregion'], 2)).toEqual({
      names: [{ name: 'order_date', originalName: null }, { name: 'region', originalName: '\tregion' }],
      renamed: [],
    });
  });
});

describe('isBlankRow', () => {
  it('treats nulls, empty strings, and whitespace as blank', () => {
    expect(isBlankRow([])).toBe(true);
    expect(isBlankRow([null, '', '   '])).toBe(true);
    expect(isBlankRow([null, 0])).toBe(false);
  });
});
