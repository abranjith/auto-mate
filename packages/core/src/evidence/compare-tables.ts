// ---------------------------------------------------------------------------
// Comparing what a run made with what it was given (FEAT-117 TASK-006). Pure:
// tables are described by the caller, and no row ever reaches this module.
//
// A comparison is made only where it means something. With several input tables
// nobody can say which one a result "should" match, so no row difference and no
// missing columns are reported.
// ---------------------------------------------------------------------------

import type { TableProfile } from '../contracts/upload-api';
import { resolveColumnNames } from '../ingestion/header-detection';
import { truncateCell } from '../ingestion/table-profiler';
import { MAX_EVIDENCE_COLUMN_NAMES } from './limits';
import type { ColumnChange, EvidenceInput, EvidenceTable } from './result-evidence';

/** One input table: its profile and the name of the file it came from. */
export interface InputTable { readonly label: string; readonly table: Pick<TableProfile, 'sheetName' | 'isHidden' | 'rowCount' | 'rowCountExact' | 'columnCount' | 'hasHeader' | 'columns'> }

/** What a reader saw of one output table: counts, headings, and only the first row. */
export interface CountedTable {
  readonly sheetName: string | null;
  /** Heading cells, or null when the reader found none. */
  readonly header: readonly string[] | null;
  /** The first row that is not blank, when there is no header. */
  readonly firstRow: { readonly cells: readonly string[]; readonly isText: boolean } | null;
  /** Rows that are not blank, without the header. */
  readonly rowCount: number;
  readonly rowCountExact: boolean;
  readonly columnCount: number;
}

/** A column, by the name a person knows it by and every name a script may write for it. */
interface NamedColumn { readonly label: string; readonly keys: readonly string[] }

/**
 * Name columns so that both sides of a comparison agree. A blank or repeated
 * heading gets the profiler's safe name; pandas writes its own (`Unnamed: 2`,
 * `total.1`), so those count as the same column.
 */
function nameColumns(headings: readonly { readonly name: string; readonly originalName: string | null }[]): NamedColumn[] {
  const seen = new Map<string, number>();
  return headings.map(({ name, originalName }, position) => {
    const heading = (originalName ?? name).trim();
    if (heading === '') return { label: name, keys: [name, `Unnamed: ${position}`] };
    const earlier = seen.get(heading) ?? 0;
    seen.set(heading, earlier + 1);
    return { label: heading, keys: earlier === 0 ? [heading] : [name, `${heading}.${earlier}`] };
  });
}

/** Whether two columns share a name. */
const known = (columns: readonly NamedColumn[]): ReadonlySet<string> => new Set(columns.flatMap(({ keys }) => keys));
const missingFrom = (columns: readonly NamedColumn[], names: ReadonlySet<string>): ColumnChange => {
  const missing = columns.filter(({ keys }) => !keys.some((key) => names.has(key)));
  return { count: missing.length, names: missing.slice(0, MAX_EVIDENCE_COLUMN_NAMES).map(({ label }) => truncateCell(label)) };
};

/** The headings a counted table really has, and whether its first row was one of them. */
function headingsOf(counted: CountedTable, inputNames: ReadonlySet<string>): { headings: EvidenceTable['headings']; cells: readonly string[] | null; firstRowIsHeading: boolean } {
  if (counted.header) return { headings: 'detected', cells: counted.header, firstRowIsHeading: false };
  const row = counted.firstRow;
  const cells = row?.cells.map((cell) => cell.trim()).filter((cell) => cell !== '') ?? [];
  const matches = cells.filter((cell) => inputNames.has(cell)).length;
  if (row && matches > 0 && matches * 2 >= cells.length) return { headings: 'matched', cells: row.cells, firstRowIsHeading: true };
  // The workbook reader reports no header above an empty table, so one row of words is read as headings.
  if (row?.isText && counted.rowCount === 1 && counted.rowCountExact) return { headings: 'detected', cells: row.cells, firstRowIsHeading: true };
  return { headings: 'unknown', cells: null, firstRowIsHeading: false };
}

/**
 * The input tables that hold rows. An empty second sheet is not something a result can be compared with.
 *
 * @param inputs Input tables, as profiles or as stored facts.
 * @returns Those with at least one row.
 * @example filledTables(facts.inputs).length === 1 // a row difference means something
 */
export function filledTables<T extends { readonly rowCount: number }>(inputs: readonly T[]): T[] {
  return inputs.filter(({ rowCount }) => rowCount > 0);
}

/**
 * Describe the input tables of a run.
 *
 * @param inputs The profiled tables, in file order.
 * @returns Their counts and labels.
 * @example describeInputs([{ label: 'sales.csv', table }])[0].rowCount
 */
export function describeInputs(inputs: readonly InputTable[]): EvidenceInput[] {
  return inputs.map(({ label, table }) => ({ label, sheetName: table.sheetName, isHidden: table.isHidden, rowCount: table.rowCount, rowCountExact: table.rowCountExact, columnCount: table.columnCount }));
}

/**
 * Compare one output table with the input tables.
 *
 * @param counted What the reader counted.
 * @param inputs Every input table of the run.
 * @returns The table's facts. `columns` is null when either side has no known headings.
 * @example compareTable(counted, inputs).columns?.added.count
 */
export function compareTable(counted: CountedTable, inputs: readonly InputTable[]): EvidenceTable {
  const filled = inputs.filter(({ table }) => table.rowCount > 0);
  const comparable = filled.length > 0 && filled.every(({ table }) => table.hasHeader);
  const inputColumns = comparable ? filled.map(({ table }) => nameColumns(table.columns)) : [];
  const inputNames = known(inputColumns.flat());
  const { headings, cells, firstRowIsHeading } = headingsOf(counted, inputNames);
  const made = cells ? nameColumns(resolveColumnNames(cells, Math.max(cells.length, counted.columnCount)).names) : null;
  return {
    sheetName: counted.sheetName,
    rowCount: counted.rowCount - (firstRowIsHeading ? 1 : 0),
    rowCountExact: counted.rowCountExact,
    columnCount: counted.columnCount,
    headings,
    columns: made && comparable ? { added: missingFrom(made, inputNames), removed: inputColumns.length === 1 ? missingFrom(inputColumns[0]!, known(made)) : null } : null,
  };
}
