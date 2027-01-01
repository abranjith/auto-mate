// Cells, headings, and the search of a table page (FEAT-109, FEAT-124).
import { truncateCell, type CellValue } from '@automate/core';

/** A row as either reader gives it. */
export type TableRow = readonly CellValue[] | readonly string[];

/** Whether a row belongs on the page. */
export type RowFilter = (row: TableRow) => boolean;

/** The rows of one page, and what was read to find them. */
export interface RowPage {
  readonly rows: string[][];
  readonly hasMore: boolean;
  readonly scannedRows: number;
  readonly scannedRowsCapped: boolean;
  readonly truncatedCellCount: number;
  readonly datesSortedAsText: boolean;
}

/** A cell as text: exactly what the file holds, never evaluated. */
export function cellText(value: CellValue | string | undefined): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().replace('T00:00:00.000Z', '');
  return String(value);
}

/** Cuts cells to the length a page shows, and counts how many it cut. */
export class CellCutter {
  count = 0;

  /** @param value A cell. @returns Its text, at most 200 characters. */
  cell(value: CellValue | string): string {
    const text = cellText(value);
    const cut = truncateCell(text);
    if (cut !== text) this.count += 1;
    return cut;
  }
}

/** The headings, or `Column N` where the file gives none. */
export function columnsOf(header: TableRow | null, width: number): string[] {
  if (header) return Array.from(header, (cell, index) => cellText(cell) || `Column ${index + 1}`);
  return Array.from({ length: width }, (_, index) => `Column ${index + 1}`);
}

/** Text as a search compares it: one form for accented letters, and no upper or lower case. */
const folded = (text: string) => text.normalize('NFC').toLowerCase();

/**
 * Build the test for a search.
 * @param search The text to find, literally, in any cell's full text; absent matches every row.
 */
export function rowFilter(search: string | undefined): RowFilter {
  if (search === undefined) return () => true;
  const wanted = folded(search);
  return (row) => row.some((cell) => folded(cellText(cell)).includes(wanted));
}
