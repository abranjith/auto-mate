// ---------------------------------------------------------------------------
// Example requests that fit the attached files (FEAT-116).
//
// Module invariant: pure and synchronous. No AI, no network, no I/O. Column
// names come from a person's file, so they are cleaned here and must be
// rendered as text only.
// ---------------------------------------------------------------------------

import type { ColumnProfile, TableProfile } from '../contracts/upload-api';

/** A ready-made request a person can choose and edit. */
export interface ExampleRequest {
  readonly id: 'missing-dates' | 'combine' | 'monthly' | 'totals' | 'clean-up';
  readonly label: string;
  readonly request: string;
}

/** The profiles of one attached file: one entry per table or worksheet. */
export type ProfiledFile = readonly TableProfile[];

/** How many examples are offered at once. */
export const MAX_EXAMPLE_REQUESTS = 3;
const MAX_COLUMN_NAME_CHARS = 60;
/** A text column with this many different values makes a readable set of groups. */
const GROUP_VALUES = { min: 2, max: 50 } as const;

/** A column that can be named in a sentence, with its name made safe to quote. */
interface NamedColumn { readonly column: ColumnProfile; readonly name: string }

/** Clean a column name for use in a sentence, or refuse it. */
function usableName(column: ColumnProfile): string | null {
  // eslint-disable-next-line no-control-regex -- control characters are exactly what is removed
  const name = column.name.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ').replaceAll('"', "'").replace(/\s+/g, ' ').trim();
  if (name.length === 0 || name.length > MAX_COLUMN_NAME_CHARS || /^column_\d+$/i.test(name)) return null;
  return name;
}

/** Whether adding up a number column would mean nothing: it holds identifiers or map coordinates. */
function isNotAnAmount({ column, name }: NamedColumn): boolean {
  if (/(^|[^a-z])id$/i.test(name) || /[a-z]I[dD]$/.test(name) || /^(lat|lon|lng|long|latitude|longitude)$/i.test(name)) return true;
  // Past the tracking limit the count is unknown; a whole number with that many values is most likely an identifier.
  if (column.distinctCount === null) return column.inferredType === 'integer';
  return column.valueCount > 1 && column.distinctCount === column.valueCount;
}

/** Named columns of the first table that has any, in column order. */
function namedColumns(files: readonly ProfiledFile[]): readonly NamedColumn[] {
  for (const table of files.flat()) {
    if (table.isHidden || table.rowCount === 0) continue;
    const named = table.columns.flatMap((column) => { const name = usableName(column); return name === null ? [] : [{ column, name }]; });
    if (named.length > 0) return named;
  }
  return [];
}

/** Whether every file holds the same columns, so their rows can be put together. */
function shareColumns(files: readonly ProfiledFile[]): boolean {
  if (files.length < 2) return false;
  const signatures = files.map((tables) => (tables[0]?.columns ?? []).map(usableName));
  const first = JSON.stringify([...(signatures[0] ?? [])].sort());
  return signatures.every((names) => names.length > 0 && !names.includes(null) && JSON.stringify([...names].sort()) === first);
}

/** Offer the examples that name particular columns. */
function columnExamples(columns: readonly NamedColumn[]): ExampleRequest[] {
  const isDate = ({ column }: NamedColumn) => column.inferredType === 'date' || column.inferredType === 'datetime';
  const missing = columns.find((item) => isDate(item) && item.column.nullCount + item.column.blankCount > 0);
  const amounts = columns.filter((item) => (item.column.inferredType === 'decimal' || item.column.inferredType === 'integer') && !isNotAnAmount(item));
  // A decimal column is more often the one worth adding up than a whole-number one.
  const amount = amounts.find(({ column }) => column.inferredType === 'decimal') ?? amounts[0];
  const group = columns.find(({ column }) => column.inferredType === 'string' && column.distinctCount !== null && column.distinctCount >= GROUP_VALUES.min && column.distinctCount <= GROUP_VALUES.max);
  const date = columns.find(isDate);
  return [
    ...(missing ? [{ id: 'missing-dates' as const, label: `List the rows with no "${missing.name}"`, request: `List the rows where "${missing.name}" is blank, and give me the list as a file.` }] : []),
    ...(date && amount ? [{ id: 'monthly' as const, label: `Show "${amount.name}" by month`, request: `Show how the total of "${amount.name}" changed from month to month, using the dates in "${date.name}", as a chart.` }] : []),
    ...(group && amount ? [{ id: 'totals' as const, label: `Total "${amount.name}" for each "${group.name}"`, request: `Add up "${amount.name}" for each "${group.name}". Give me the totals as a table and a chart, largest first.` }] : []),
  ];
}

/**
 * Suggest requests that fit the attached files, the most specific first.
 *
 * @param files The stored profiles of each attached file. A file that could not be read has none.
 * @returns Up to three examples; empty when nothing fits.
 * @example suggestRequests([[profile]]).map(({ label }) => label)
 */
export function suggestRequests(files: readonly ProfiledFile[]): ExampleRequest[] {
  const columns = namedColumns(files);
  if (columns.length === 0) return [];
  const cleanUp: ExampleRequest = { id: 'clean-up', label: 'Clean up the file', request: `Clean up ${files.length > 1 ? 'these files' : 'this file'}: remove exact duplicates, and give me the cleaned file and a list of what you changed.` };
  const combine: ExampleRequest[] = shareColumns(files) ? [{ id: 'combine', label: 'Combine these files into one', request: 'Combine these files into one file, with a column that says which file each row came from.' }] : [];
  return [...combine, ...columnExamples(columns)].slice(0, MAX_EXAMPLE_REQUESTS - 1).concat(cleanUp);
}
