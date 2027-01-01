// ---------------------------------------------------------------------------
// The order of a sorted table column (FEAT-124 TASK-004).
//
// Blank cells come last in both directions. Before them come numbers, then
// dates, then everything else as text; descending reverses those three. Equal
// cells keep the order they have in the file.
//
// Text dates are dates here only when ONE layout explains every text date in
// the column. `03/04/2026` can be read two ways, and FEAT-104's rule is that
// Auto-Mate never guesses which: such a column sorts as text and says so.
//
// Browser-safe and pure.
// ---------------------------------------------------------------------------

import { cellText, matchTemporal, parseNumber, type CellValue } from '../ingestion/type-inference';

export type SortDirection = 'asc' | 'desc';

/** The sorted order of a column. */
export interface RowOrder {
  /** Positions in the cells given, in their new order. */
  readonly order: number[];
  /** The column holds text dates that could not be read one certain way, so they were sorted as text. */
  readonly datesSortedAsText: boolean;
}

const NUMBER = 0;
const DATE = 1;
const TEXT = 2;
const BLANK = 3;
type SortKey = { readonly group: typeof NUMBER | typeof DATE; readonly value: number } | { readonly group: typeof TEXT; readonly value: string } | { readonly group: typeof BLANK };

const COLLATOR = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** An ISO date, with or without a time, as milliseconds. */
const millis = (iso: string) => Date.parse(iso.length === 10 ? `${iso}T00:00:00Z` : `${iso}Z`);

/** The one date layout that explains every text date in the column, or null when none or several do. */
function commonLayout(cells: readonly CellValue[]): { layout: number | null; hasTextDates: boolean } {
  let mask = -1;
  let hasTextDates = false;
  for (const cell of cells) {
    const readings = typeof cell === 'string' ? matchTemporal(cell.trim()) : null;
    if (!readings) continue;
    hasTextDates = true;
    mask &= readings.mask;
  }
  const single = hasTextDates && mask !== 0 && (mask & (mask - 1)) === 0;
  return { layout: single ? 31 - Math.clz32(mask) : null, hasTextDates };
}

/** What one cell is compared by. */
function keyOf(cell: CellValue, layout: number | null): SortKey {
  if (cell instanceof Date) return Number.isNaN(cell.getTime()) ? { group: BLANK } : { group: DATE, value: cell.getTime() };
  if (typeof cell === 'number' && Number.isFinite(cell)) return { group: NUMBER, value: cell };
  const text = cellText(cell).trim();
  if (text === '') return { group: BLANK };
  if (typeof cell !== 'string') return { group: TEXT, value: text };
  const number = parseNumber(text);
  if (number) return { group: NUMBER, value: number.value };
  const iso = layout === null ? undefined : matchTemporal(text)?.iso.get(layout);
  return iso === undefined ? { group: TEXT, value: text } : { group: DATE, value: millis(iso) };
}

/** Compare two cells that are not blank, ascending. */
function compareKeys(a: SortKey, b: SortKey): number {
  if (a.group !== b.group) return a.group - b.group;
  if (a.group === TEXT && b.group === TEXT) return COLLATOR.compare(a.value, b.value);
  return a.group !== BLANK && b.group !== BLANK ? Number(a.value) - Number(b.value) : 0;
}

/**
 * Sort a column's cells.
 *
 * @param cells One cell for each row, in file order.
 * @param direction `asc` or `desc`. Blank cells come last either way.
 * @returns The new order, and whether its text dates had to be sorted as text.
 * @example orderRows(['10', '9', ''], 'asc').order // [1, 0, 2]
 */
export function orderRows(cells: readonly CellValue[], direction: SortDirection): RowOrder {
  const { layout, hasTextDates } = commonLayout(cells);
  const keys = cells.map((cell) => keyOf(cell, layout));
  const sign = direction === 'desc' ? -1 : 1;
  const order = keys.map((_, index) => index).sort((left, right) => {
    const [a, b] = [keys[left]!, keys[right]!];
    if (a.group === BLANK || b.group === BLANK) return a.group === b.group ? left - right : a.group === BLANK ? 1 : -1;
    return sign * compareKeys(a, b) || left - right;
  });
  return { order, datesSortedAsText: hasTextDates && layout === null };
}
