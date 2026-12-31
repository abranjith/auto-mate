// ---------------------------------------------------------------------------
// Finding a column by the name a saved script knows it by (FEAT-114 TASK-006).
//
// Module invariant: pure and synchronous, no Node built-ins, no I/O.
//
// A table's column names depend on whether a header row was found, and that can
// differ between the file a task was saved from and the file it runs on now. The
// file is the same either way, so the saved script still works; only the profiler's
// name for the column moved. Sample cells are compared here and never returned.
// ---------------------------------------------------------------------------

import type { ColumnProfile, TableProfile } from '../contracts/upload-api';
import { resolveColumnNames } from './header-detection';

/** The table facts a lookup needs. */
export type ProfiledColumnSource = Pick<TableProfile, 'columns' | 'notes' | 'hasHeader' | 'sampleRows'>;

/**
 * Find the column a script calls `name`.
 *
 * Tried in order: the exact name; then, when the header was inferred, `column_N`
 * as the column at that position, because the same file had no header before;
 * then, when the table has no header, the first sample row read as headings,
 * because its headings may be sitting there unrecognised. A table whose header
 * was certain gets no second chance, so a column that is really missing is missed.
 *
 * @param table The profiled table.
 * @param name The column name the script or contract declares.
 * @returns The matching column, or undefined.
 * @example findProfiledColumn(table, 'column_2')?.name // 'city'
 */
export function findProfiledColumn(table: ProfiledColumnSource, name: string): ColumnProfile | undefined {
  const exact = table.columns.find((column) => column.name === name);
  if (exact) return exact;
  if (table.notes.some(({ code }) => code === 'header_inferred')) {
    const position = /^column_([1-9]\d*)$/.exec(name)?.[1];
    return position === undefined ? undefined : table.columns.find((column) => column.position === Number(position) - 1);
  }
  const first = table.sampleRows[0];
  if (table.hasHeader || !first) return undefined;
  const position = resolveColumnNames(first, table.columns.length).names.findIndex((heading) => heading.name === name);
  return position < 0 ? undefined : table.columns.find((column) => column.position === position);
}
