import { describe, expect, it } from 'vitest';
import { orderRows, type SortDirection } from '../../artifacts/table-order';
import type { CellValue } from '../../ingestion/type-inference';

const sorted = (cells: readonly CellValue[], direction: SortDirection = 'asc') => orderRows(cells, direction).order.map((index) => cells[index]);
const day = (year: number, month: number, date: number) => new Date(Date.UTC(year, month - 1, date));

describe('orderRows', () => {
  it.each<[string, CellValue[], CellValue[]]>([
    ['whole numbers written as text by value', ['10', '9', '100', '-3'], ['-3', '9', '10', '100']],
    ['decimals by value', ['1.5', '1.25', '.5'], ['.5', '1.25', '1.5']],
    ['numbers from a workbook beside numbers as text', [10, '9', 9.5], ['9', 9.5, 10]],
    ['text without regard to case or accents', ['banana', 'Apple', 'éclair', 'cherry', 'Date'], ['Apple', 'banana', 'cherry', 'Date', 'éclair']],
    ['numbers inside text by value', ['item 10', 'item 9'], ['item 9', 'item 10']],
    ['numbers before dates before text', ['N/A', '2026-01-02', '7', 'abc'], ['7', '2026-01-02', 'abc', 'N/A']],
    ['a code with leading zeros as text', ['0012', '13', '9'], ['9', '13', '0012']],
    ['true and false as text', [true, false, 2], [2, false, true]],
  ])('sorts %s', (_label, cells, expected) => {
    expect(sorted(cells)).toEqual(expected);
  });

  it('reverses numbers, dates, and text when descending', () => {
    expect(sorted(['7', 'abc', '2026-01-02', '9'], 'desc')).toEqual(['abc', '2026-01-02', '9', '7']);
  });

  it.each(['asc', 'desc'] as const)('puts every kind of blank last, in file order (%s)', (direction) => {
    const cells = [null, '5', '', '4', '   ', new Date(Number.NaN)];
    expect(orderRows(cells, direction).order.slice(2)).toEqual([0, 2, 4, 5]);
  });

  it.each(['asc', 'desc'] as const)('keeps file order for equal cells (%s)', (direction) => {
    expect(orderRows(['b', 'a', 'B', 'a', '1', '1.0'], direction).order).toEqual(direction === 'asc' ? [4, 5, 1, 3, 0, 2] : [0, 2, 1, 3, 4, 5]);
  });

  it('sorts dates from a workbook, and beside text dates of one layout', () => {
    expect(sorted([day(2026, 3, 1), day(2025, 12, 31)])).toEqual([day(2025, 12, 31), day(2026, 3, 1)]);
    expect(sorted(['2026-02-01', day(2026, 1, 15), '2026-01-01'])).toEqual(['2026-01-01', day(2026, 1, 15), '2026-02-01']);
  });

  it('reads day and month from a column that settles it', () => {
    const { order, datesSortedAsText } = orderRows(['03/04/2026', '25/04/2026', '01/05/2026'], 'asc');
    expect([order, datesSortedAsText]).toEqual([[0, 1, 2], false]);
  });

  it.each([
    ['every date can be read two ways', ['03/04/2026', '01/12/2026'], [1, 0]],
    ['the dates are written in different ways', ['2026-05-01', '25/04/2026'], [1, 0]],
  ])('sorts as text and says so when %s', (_label, cells, order) => {
    expect(orderRows(cells, 'asc')).toEqual({ order, datesSortedAsText: true });
  });

  it('says nothing about dates when there are none, and sorts an empty column', () => {
    expect(orderRows(['a', '1'], 'asc').datesSortedAsText).toBe(false);
    expect(orderRows([], 'asc')).toEqual({ order: [], datesSortedAsText: false });
  });
});
