// ---------------------------------------------------------------------------
// Header detection and column naming (FEAT-104 TASK-002).
//
// Module invariant: pure and synchronous, no Node built-ins, no I/O.
//
// Deciding whether a row is a header is cosmetic under D06 — this module
// decides it, and reports a confidence so the decision is visible. Renaming a
// duplicate header is never silent: the original name is kept beside the new
// one.
// ---------------------------------------------------------------------------

import { HEADER_EVIDENCE, HEADER_SCAN_ROWS } from './limits';
import { classifyCell, TypeTally, type CellValue } from './type-inference';

/** One resolved column name, with the file's own heading when the two differ. */
export interface ColumnName {
  readonly name: string;
  /** The exact heading when it differs from `name`; `''` when the file has a header row but no heading here; null otherwise. */
  readonly originalName: string | null;
}

/**
 * Which rule found the header, from the surest to the least sure.
 *
 * - `strict`: every cell is a distinct label above a typed column.
 * - `typed`: some labels are blank or repeated, above a typed column.
 * - `text`: labels above an all-text table whose values look different from them.
 */
export type HeaderBasis = 'strict' | 'typed' | 'text';

/** Whether a row is a header, how sure the detector is, and which rule decided. */
export interface HeaderDecision {
  readonly isHeader: boolean;
  readonly confidence: number;
  /** Null when the row is not a header. */
  readonly basis: HeaderBasis | null;
}

/** How sure each rule is. `strict` reports its own confidence. */
const BASIS_CONFIDENCE = { typed: 0.75, text: 0.6 } as const;

/** A row is blank when every cell is null or whitespace. */
export function isBlankRow(row: readonly CellValue[]): boolean {
  return row.every((cell) => {
    const kind = classifyCell(cell);
    return kind === 'null' || kind === 'blank';
  });
}

function isPlainText(cell: CellValue | undefined): boolean {
  return cell !== undefined && classifyCell(cell) === 'string';
}

/** True when at least one column position has a narrower-than-text type in the given rows. */
function hasTypedColumn(width: number, rows: readonly (readonly CellValue[])[], offset = 0): boolean {
  for (let column = 0; column < width; column += 1) {
    const tally = new TypeTally();
    for (const row of rows) tally.push(row[offset + column] ?? null);
    const type = tally.resolve().inferredType;
    if (type !== 'string' && type !== 'empty') return true;
  }
  return false;
}

/** Trimmed text of a cell, or `''` when it is missing or blank. */
function labelOf(cell: CellValue | undefined): string {
  return cell === undefined || cell === null ? '' : String(cell).trim();
}

/**
 * Whether a row could be headings once blank and repeated labels are allowed:
 * only plain text or blanks, with at least two labels covering half the width.
 */
function hasLabelShape(cells: readonly CellValue[], width: number): boolean {
  let labelled = 0;
  for (const cell of cells) {
    if (isPlainText(cell)) labelled += 1;
    else if (!isBlankRow([cell ?? null])) return false;
  }
  return labelled >= 2 && labelled * 2 >= width;
}

/** True when a column's values share a format its label lacks, or repeat as categories do. */
function showsTextEvidence(label: string, values: readonly string[]): boolean {
  const contrasts = (pattern: RegExp) => !pattern.test(label) && values.every((value) => pattern.test(value));
  if (values.length >= HEADER_EVIDENCE.minContrastValues && (contrasts(/@/) || contrasts(/\d/))) return true;
  return values.length >= HEADER_EVIDENCE.minRepetitionValues && new Set(values).size <= values.length * HEADER_EVIDENCE.maxDistinctShare;
}

/**
 * Whether an all-text table's first row reads as labels rather than data. A
 * label that appears again in its own column is a value, so it rules the row out.
 */
function hasTextEvidence(cells: readonly CellValue[], below: readonly (readonly CellValue[])[], offset = 0): boolean {
  let evidence = false;
  for (let column = 0; column < cells.length; column += 1) {
    const label = labelOf(cells[column]);
    if (label === '') continue;
    const values = below.map((row) => labelOf(row[offset + column])).filter((value) => value !== '');
    if (values.some((value) => value.toLowerCase() === label.toLowerCase())) return false;
    evidence ||= showsTextEvidence(label, values);
  }
  return evidence;
}

/** The original rule: every cell a distinct label, above at least one typed column. */
function strictDecision(candidate: readonly CellValue[], below: readonly (readonly CellValue[])[]): HeaderDecision {
  const rejected = (confidence: number): HeaderDecision => ({ isHeader: false, confidence, basis: null });
  if (candidate.length === 0) return rejected(1);
  if (!candidate.every(isPlainText)) {
    const typed = candidate.some((cell) => ['integer', 'decimal', 'boolean', 'temporal'].includes(classifyCell(cell)));
    return rejected(typed ? 1 : 0.5);
  }
  const labels = candidate.map((cell) => String(cell).trim());
  if (new Set(labels).size !== labels.length) return rejected(0.5);
  if (below.length === 0) return { isHeader: true, confidence: 0.5, basis: 'strict' };
  return hasTypedColumn(candidate.length, below) ? { isHeader: true, confidence: 1, basis: 'strict' } : rejected(0.5);
}

/**
 * Decide whether row 0 of a delimited file is a header.
 *
 * Row 0 is a header when every cell is non-empty plain text, no two cells are
 * equal, and at least one column is typed (number, date, boolean) in the rows
 * beneath it. A file with only one row is read as a header when that row
 * would otherwise qualify, so a header-only file keeps its column names.
 *
 * Only when that finds nothing are two looser rules tried: blank or repeated
 * labels above a typed column, then labels above an all-text table whose values
 * show evidence of being different (see `HEADER_EVIDENCE`). Without evidence the
 * row stays data and the person is asked.
 *
 * @param candidate The first non-blank row.
 * @param below The non-blank rows after it.
 * @returns The decision, its confidence, and the rule that made it.
 * @example isHeaderRow(['id', 'name'], [['1', 'Ada']]) // { isHeader: true, confidence: 1, basis: 'strict' }
 */
export function isHeaderRow(candidate: readonly CellValue[], below: readonly (readonly CellValue[])[]): HeaderDecision {
  const strict = strictDecision(candidate, below);
  if (strict.isHeader || below.length === 0 || !hasLabelShape(candidate, candidate.length)) return strict;
  if (hasTypedColumn(candidate.length, below)) return { isHeader: true, confidence: BASIS_CONFIDENCE.typed, basis: 'typed' };
  if (hasTextEvidence(candidate, below)) return { isHeader: true, confidence: BASIS_CONFIDENCE.text, basis: 'text' };
  return strict;
}

/** Where a workbook sheet's table starts, found by scanning its first rows. */
export interface SheetHeaderScan {
  /** Index of the header row within the scanned rows, or null when none qualified. */
  readonly headerRowIndex: number | null;
  /** Rows before the header (or before the first data row): titles and blanks. */
  readonly leadingRowsSkipped: number;
  /** The first column of the table; columns before it are empty in the header and in every row beneath it. */
  readonly columnOffset: number;
  /** Which rule found the header, or null when none qualified. */
  readonly basis: HeaderBasis | null;
}

function span(row: readonly CellValue[]): [number, number] | null {
  let first = -1;
  let last = -1;
  row.forEach((cell, index) => {
    const kind = classifyCell(cell ?? null);
    if (kind === 'null' || kind === 'blank') return;
    if (first < 0) first = index;
    last = index;
  });
  return first < 0 ? null : [first, last];
}

type Rows = readonly (readonly CellValue[])[];
type Extent = [number, number] | null;

/** Whether one scanned row is the header under one rule. */
function qualifies(basis: HeaderBasis, rows: Rows, index: number, extent: [number, number], widest: number): boolean {
  const [first, last] = extent;
  const width = last - first + 1;
  const cells = rows[index]!.slice(first, last + 1);
  if (basis === 'strict' ? width < 2 || width * 2 < widest || !cells.every(isPlainText) : !hasLabelShape(cells, widest)) return false;
  const below = rows.slice(index + 1).filter((row) => !isBlankRow(row));
  if (below.length === 0) return false;
  // Only the next row counts as typed evidence: a title above the real header must not borrow the data under it.
  return basis === 'text' ? hasTextEvidence(cells, below, first) : hasTypedColumn(width, [below[0]!], first);
}

/** The first populated column of the given rows; 0 when they are all empty. */
function firstColumn(extents: readonly Extent[]): number {
  const offsets = extents.filter((extent): extent is [number, number] => extent !== null).map(([first]) => first);
  return offsets.length === 0 ? 0 : Math.min(...offsets);
}

/**
 * Find a worksheet's header by scanning its first rows.
 *
 * The header is the first row whose populated cells are all plain text, that
 * spans at least two columns and at least half the widest scanned row, and
 * whose next non-blank row has a different type profile (at least one typed
 * cell under it). A one-cell title such as "Q3 Sales Report" in A1 therefore
 * never becomes the header; it and any blank rows are reported as skipped.
 *
 * When no row passes, the looser rules of `isHeaderRow` are tried in turn, each
 * over every candidate row, so a title row cannot win early. The table starts at
 * the first column populated in the header or beneath it: a blank first heading,
 * which pandas writes above its index, does not drop that column.
 *
 * Only the first `scanLimit` rows are header candidates; rows after them are
 * used solely to see what follows a candidate, so pass a few extra.
 *
 * @param rows The first rows of a sheet, as read.
 * @param scanLimit How many rows may be the header.
 * @returns The header position, the rule that found it, rows skipped above the table, and the table's first column.
 * @example findSheetHeader([['Report'], [], ['id', 'x'], [1, 2]]).headerRowIndex // 2
 */
export function findSheetHeader(rows: Rows, scanLimit = HEADER_SCAN_ROWS): SheetHeaderScan {
  const extents = rows.map(span);
  const widest = Math.max(0, ...extents.map((extent) => (extent ? extent[1] - extent[0] + 1 : 0)));
  for (const basis of ['strict', 'typed', 'text'] as const) {
    for (let index = 0; index < Math.min(rows.length, scanLimit); index += 1) {
      const extent = extents[index];
      if (!extent || !qualifies(basis, rows, index, extent, widest)) continue;
      return { headerRowIndex: index, leadingRowsSkipped: index, columnOffset: firstColumn(extents.slice(index)), basis };
    }
  }
  const firstData = extents.findIndex((extent) => extent !== null);
  return { headerRowIndex: null, leadingRowsSkipped: firstData < 0 ? rows.length : firstData, columnOffset: firstColumn(extents), basis: null };
}

/**
 * Turn header cells into unique column names.
 *
 * Empty or missing header cells become `column_N` (1-based position). A
 * repeated name becomes `name_2`, `name_3`, …. Surrounding whitespace is
 * trimmed. Whenever the name differs from the heading, the heading is preserved
 * exactly as `originalName`: a script reads the file's own heading, so the
 * difference must reach the disclosure and the synthetic fixture. A missing or
 * empty heading under a header row is therefore `''`, and one made only of
 * spaces keeps them, as pandas does. Without a header row it stays null.
 *
 * @param header Header cells, or null when the table has no header.
 * @param width How many columns the table has.
 * @returns One name per column, and the names that were created by renaming.
 * @example resolveColumnNames(['amount', 'amount'], 2).names[1] // { name: 'amount_2', originalName: 'amount' }
 */
export function resolveColumnNames(
  header: readonly CellValue[] | null,
  width: number,
): { names: ColumnName[]; renamed: string[] } {
  const used = new Set<string>();
  const renamed: string[] = [];
  const names: ColumnName[] = [];
  for (let position = 0; position < width; position += 1) {
    const raw = header?.[position];
    const heading = raw === undefined || raw === null ? '' : String(raw);
    const label = heading.trim();
    const base = label === '' ? `column_${position + 1}` : label;
    let name = base;
    for (let suffix = 2; used.has(name); suffix += 1) name = `${base}_${suffix}`;
    used.add(name);
    const wasRenamed = name !== base && label !== '';
    if (wasRenamed) renamed.push(name);
    names.push({ name, originalName: header !== null && heading !== name ? heading : null });
  }
  return { names, renamed };
}
