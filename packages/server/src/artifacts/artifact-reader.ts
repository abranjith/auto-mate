// ---------------------------------------------------------------------------
// Server-side previews (FEAT-109 TASK-005).
//
// A 400 MB CSV must not become a 400 MB fetch: tables are paged here, through
// FEAT-104's streaming `csv-parse` and `exceljs` `WorkbookReader` — the same
// readers and configuration, no second parser — and only one page crosses the
// wire. Every cell is returned VERBATIM as text (never rewritten, formula
// prefixes included), capped at 200 characters per cell, FEAT-104's
// disclosure bound, which is the right bound for a DOM too. A request never
// streams past `maxTableScanRows`; reaching it is reported as a cap rather
// than presented as a total — FEAT-104's `row_count_exact` lesson.
//
// Text, JSON, and Markdown return their head, up to the preview cap, decoded
// as UTF-8 with replacement rather than throwing. Markdown past the cap is
// refused instead: a cut document rendered as formatted text can read as a
// complete one.
//
// A page can also be searched or sorted (FEAT-124). Both cover the same window
// of rows, and say when it ended before the file did.
//
// Nothing read here is logged, and no message repeats a sheet name or a search.
// ---------------------------------------------------------------------------

import { open } from 'node:fs/promises';
import { ValidationError, type CellValue, type SortDirection, type TablePage } from '@automate/core';
import { openCsv } from '../ingestion/csv-reader';
import { openWorkbook, type XlsxSheet, type XlsxWorkbook } from '../ingestion/xlsx-reader';
import { CellCutter, columnsOf, rowFilter, type RowFilter, type RowPage, type TableRow } from './table-rows';
import { readSorted } from './sorted-rows';

export interface TableReadLimits {
  /** Rows one request may stream through before reporting the cap. */
  readonly maxTableScanRows: number;
  /** FEAT-104's workbook inflation budget. */
  readonly maxInflatedBytes: number;
}

/** U+FEFF, dropped from the start of a text preview. */
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);

/** Which rows of a table to show, and in what order. An absent field means the first sheet, every row, or file order. */
export interface TableView {
  readonly sheet?: string;
  readonly search?: string;
  /** 0-based column position. */
  readonly sort?: number;
  readonly direction?: SortDirection;
}

/** A page before the route adds the stored formula count. */
export type TablePageBody = Omit<TablePage, 'formulaCellCount'>;

/** The sheet names a page reports. */
interface SheetNames { readonly sheet: string | null; readonly otherSheets: string[] }

/** One table, open at its first data row. */
interface OpenTable {
  readonly header: readonly (CellValue | string)[] | null;
  readonly rows: AsyncIterable<TableRow>;
  /** Call after the rows were read: walking on to other sheets abandons this one. */
  names(): Promise<SheetNames>;
  close(): void;
}

/** The page asked for, from a table in file order: reading stops as soon as the page is full and one more match is seen. */
async function readInOrder(rows: AsyncIterable<TableRow>, offset: number, limit: number, cap: number, matches: RowFilter): Promise<RowPage> {
  const page: string[][] = [];
  const cut = new CellCutter();
  let scannedRows = 0;
  let matched = 0;
  for await (const row of rows) {
    if (scannedRows >= cap) return { rows: page, hasMore: false, scannedRows, scannedRowsCapped: true, truncatedCellCount: cut.count, datesSortedAsText: false };
    scannedRows += 1;
    if (!matches(row)) continue;
    if (page.length >= limit) return { rows: page, hasMore: true, scannedRows, scannedRowsCapped: false, truncatedCellCount: cut.count, datesSortedAsText: false };
    matched += 1;
    if (matched > offset) page.push(row.map((cell) => cut.cell(cell)));
  }
  return { rows: page, hasMore: false, scannedRows, scannedRowsCapped: false, truncatedCellCount: cut.count, datesSortedAsText: false };
}

async function openCsvTable(filePath: string, limits: TableReadLimits, signal: AbortSignal): Promise<OpenTable> {
  const table = await openCsv(filePath, { maxRows: limits.maxTableScanRows + 1, signal });
  return { header: table.header, rows: table.rows, names: () => Promise.resolve({ sheet: null, otherSheets: [] }), close: () => table.close() };
}

/** Sheets named after the first, walked only when a plain first page is asked for. */
const MAX_LISTED_SHEETS = 20;

/**
 * The other sheets' names. Excel writes the workbook part first, so the names
 * are usually known already; a writer that puts it last (openpyxl, exceljs's
 * streaming writer) leaves them unknown until the sheets have streamed past.
 * They are walked only for a plain first page (`walk`), so no other page pays for it.
 */
async function otherSheetNames(workbook: XlsxWorkbook, sheets: AsyncIterator<{ name: string }>, shown: string, walk: boolean): Promise<string[]> {
  const known = workbook.sheetNames();
  if (known.length > 0 || !walk) return known.filter((name) => name !== shown);
  const names: string[] = [];
  for (let next = await sheets.next(); !next.done && names.length < MAX_LISTED_SHEETS; next = await sheets.next()) names.push(next.value.name);
  return names;
}

/** Step through the workbook to the sheet asked for, or to the first. @throws ValidationError when no sheet has that name. */
async function findSheet(sheets: AsyncIterator<XlsxSheet>, wanted: string | undefined): Promise<XlsxSheet | null> {
  for (let next = await sheets.next(); !next.done; next = await sheets.next()) {
    if (wanted === undefined || next.value.name === wanted) return next.value;
  }
  if (wanted !== undefined) throw new ValidationError('This workbook has no sheet with that name.');
  return null;
}

async function openXlsxTable(filePath: string, limits: TableReadLimits, signal: AbortSignal, wanted: string | undefined, walk: boolean): Promise<OpenTable> {
  // A sheet asked for by name may be stored after the cap; the inflation budget still bounds the read.
  const workbook = openWorkbook(filePath, { maxSheets: wanted === undefined ? MAX_LISTED_SHEETS + 1 : Number.POSITIVE_INFINITY, maxInflatedBytes: limits.maxInflatedBytes, signal });
  try {
    const sheets = workbook.sheets[Symbol.asyncIterator]();
    const sheet = await findSheet(sheets, wanted);
    return {
      header: sheet?.header ?? null,
      rows: sheet?.rows ?? (async function* () { /* a workbook without sheets has no rows */ })(),
      names: async () => (sheet ? { sheet: sheet.name, otherSheets: await otherSheetNames(workbook, sheets, sheet.name, walk) } : { sheet: null, otherSheets: [] }),
      close: () => workbook.close(),
    };
  } catch (cause) {
    workbook.close();
    throw cause;
  }
}

/**
 * Read one page of a CSV, or of one sheet of a workbook.
 *
 * @param filePath Absolute path inside the data root.
 * @param type `csv` or `xlsx`.
 * @param offset Rows to skip, counted after the search and in the order asked for.
 * @param limit Rows to return.
 * @param limits The per-request scan cap and the workbook inflation budget.
 * @param signal Cancels the read, for example when the client disconnects.
 * @param view The sheet, the search, and the sorting; the first sheet's rows in file order when absent.
 * @returns The columns, the rows as verbatim text, and whether more rows follow or the scan was capped.
 * @throws ValidationError for a sheet the file does not have; FEAT-104's ParseFailedError or WorkbookTooLargeError for a file that cannot be read as a table.
 */
export async function readTablePage(filePath: string, type: 'csv' | 'xlsx', offset: number, limit: number, limits: TableReadLimits, signal: AbortSignal, view: TableView = {}): Promise<TablePageBody> {
  if (type === 'csv' && view.sheet !== undefined) throw new ValidationError('This file has no sheets to choose from.');
  const plain = offset === 0 && view.sheet === undefined && view.search === undefined && view.sort === undefined;
  const open = () => (type === 'csv' ? openCsvTable(filePath, limits, signal) : openXlsxTable(filePath, limits, signal, view.sheet, plain));
  const matches = rowFilter(view.search);
  const table = await open();
  try {
    const page = view.sort === undefined
      ? await readInOrder(table.rows, offset, limit, limits.maxTableScanRows, matches)
      : await readSorted({ first: table.rows, again: () => rowsOf(open) }, { column: view.sort, direction: view.direction ?? 'asc', offset, limit, cap: limits.maxTableScanRows, matches });
    const cut = new CellCutter();
    const width = Math.max(table.header?.length ?? 0, ...page.rows.map((row) => row.length));
    const columns = columnsOf(table.header, width).map((name) => cut.cell(name));
    return { columns, ...page, truncatedCellCount: page.truncatedCellCount + cut.count, offset, limit, ...(await table.names()) };
  } finally {
    table.close();
  }
}

/** Open the table again and give its rows, closing it when the reader is done or stops early. */
async function* rowsOf(open: () => Promise<OpenTable>): AsyncGenerator<TableRow> {
  const table = await open();
  try { yield* table.rows; } finally { table.close(); }
}

/**
 * Read the head of a text file.
 *
 * @param filePath Absolute path inside the data root.
 * @param maxBytes At most this many bytes are read.
 * @returns The decoded head (invalid UTF-8 becomes U+FFFD), whether it was cut, and the sizes.
 */
export async function readTextPreview(filePath: string, maxBytes: number): Promise<{ text: string; truncated: boolean; byteSize: number; previewBytes: number }> {
  const handle = await open(filePath, 'r');
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, maxBytes);
    const buffer = Buffer.alloc(length);
    let read = 0;
    while (read < length) {
      const { bytesRead } = await handle.read(buffer, read, length - read, read);
      if (bytesRead === 0) break;
      read += bytesRead;
    }
    const truncated = size > read;
    // A cut mid-character decodes as one replacement character rather than failing.
    const text = new TextDecoder('utf-8', { fatal: false }).decode(buffer.subarray(0, read));
    return { text: (text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text), truncated, byteSize: size, previewBytes: read };
  } finally {
    await handle.close();
  }
}
