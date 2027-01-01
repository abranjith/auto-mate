// ---------------------------------------------------------------------------
// One page of a sorted table, in two streaming passes (FEAT-124 TASK-004).
//
// The first pass keeps a row number and one short key for each matching row, up
// to the row window. The second collects only the page's own rows. A whole
// table is never in memory, which is FEAT-109's bound.
// ---------------------------------------------------------------------------

import { TABLE_CELL_MAX_CHARS, orderRows, type CellValue, type RowOrder, type SortDirection } from '@automate/core';
import { CellCutter, type RowFilter, type RowPage, type TableRow } from './table-rows';

export interface SortRequest {
  /** 0-based position of the column to sort by. */
  readonly column: number;
  readonly direction: SortDirection;
  readonly offset: number;
  readonly limit: number;
  /** Rows to read before reporting the cap. */
  readonly cap: number;
  readonly matches: RowFilter;
}

/** The same rows twice: an open stream, and a way to read them again from the start. */
export interface RowSource {
  readonly first: AsyncIterable<TableRow>;
  again(): AsyncIterable<TableRow>;
}

/** What the first pass learned: the matching rows' numbers and how they sort. */
interface SortedKeys extends RowOrder { readonly rowNumbers: readonly number[]; readonly scannedRows: number; readonly scannedRowsCapped: boolean }

/** A cell short enough to keep one of for every row. */
function keyCell(cell: CellValue | undefined): CellValue {
  return typeof cell === 'string' ? cell.slice(0, TABLE_CELL_MAX_CHARS) : cell ?? null;
}

async function readKeys(rows: AsyncIterable<TableRow>, { column, direction, cap, matches }: SortRequest): Promise<SortedKeys> {
  const rowNumbers: number[] = [];
  const keys: CellValue[] = [];
  let scannedRows = 0;
  let scannedRowsCapped = false;
  for await (const row of rows) {
    if (scannedRows >= cap) { scannedRowsCapped = true; break; }
    if (matches(row)) { rowNumbers.push(scannedRows); keys.push(keyCell(row[column])); }
    scannedRows += 1;
  }
  return { ...orderRows(keys, direction), rowNumbers, scannedRows, scannedRowsCapped };
}

/** Collect the rows with these numbers, each at its place on the page. */
async function collectRows(rows: AsyncIterable<TableRow>, places: ReadonlyMap<number, number>, cut: CellCutter): Promise<string[][]> {
  const page: string[][] = [];
  let found = 0;
  let number = 0;
  for await (const row of rows) {
    const place = places.get(number);
    number += 1;
    if (place === undefined) continue;
    page[place] = row.map((cell) => cut.cell(cell));
    found += 1;
    if (found === places.size) break;
  }
  // Without gaps, should the file have become shorter between the two passes.
  return page.filter(() => true);
}

/**
 * Read one page of a sorted table.
 * @param source The rows, readable twice.
 * @param request The column, the direction, the page, the row window, and the search.
 * @returns The page's rows in sorted order; the order covers only the rows inside the window.
 */
export async function readSorted(source: RowSource, request: SortRequest): Promise<RowPage> {
  const keys = await readKeys(source.first, request);
  const wanted = keys.order.slice(request.offset, request.offset + request.limit);
  const cut = new CellCutter();
  const places = new Map(wanted.map((position, place) => [keys.rowNumbers[position]!, place]));
  const rows = places.size === 0 ? [] : await collectRows(source.again(), places, cut);
  return { rows, hasMore: keys.order.length > request.offset + request.limit, scannedRows: keys.scannedRows, scannedRowsCapped: keys.scannedRowsCapped, truncatedCellCount: cut.count, datesSortedAsText: keys.datesSortedAsText };
}
