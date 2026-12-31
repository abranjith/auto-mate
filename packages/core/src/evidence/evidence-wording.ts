// ---------------------------------------------------------------------------
// Evidence in plain sentences (FEAT-117 TASK-006). They say what was counted and
// how it differs. They never say why, and never that a result is right: a file
// with fewer rows may be exactly what the person asked for.
// ---------------------------------------------------------------------------

import { filledTables } from './compare-tables';
import type { EvidenceInput, EvidenceOutput, EvidenceTable, ResultEvidence } from './result-evidence';

/** Shown under every count. */
export const EVIDENCE_LIMIT_NOTE = "Auto-Mate counted the rows. It can't tell whether they are the ones you wanted.";
/** Shown when nothing could be measured. */
export const EVIDENCE_UNAVAILABLE = 'Auto-Mate could not measure this result. Check it yourself before you answer.';
/** Shown when no output is a table. */
export const EVIDENCE_NO_TABLES = 'Auto-Mate counts only tables, so it did not measure these files.';
/** Shown for a run from before outputs were measured. */
export const EVIDENCE_NOT_RECORDED = 'Auto-Mate did not measure the results of this run.';

const number = (value: number): string => value.toLocaleString('en-US');
/** "1,180 rows", "1 row", or "at least 5 rows". */
function rows(count: number, exact: boolean): string {
  return `${exact ? '' : 'at least '}${number(count)} ${count === 1 ? 'row' : 'rows'}`;
}

/** A table's row count, ready to show. */
export interface RowWording {
  /** The input's count for the figure, or null when there is nothing to compare with. */
  readonly before: string | null;
  readonly after: string;
  /** The figure as a sentence, for a screen reader. */
  readonly spoken: string;
  /** The difference in words, or null when none can be stated. */
  readonly difference: string | null;
}

/** The difference in words. Only two exact counts have one. */
function differenceOf(before: EvidenceInput, after: EvidenceTable): string | null {
  if (!before.rowCountExact || !after.rowCountExact) return null;
  const change = after.rowCount - before.rowCount;
  return change === 0 ? 'The same number of rows as your file.' : `${number(Math.abs(change))} ${change < 0 ? 'fewer' : 'more'} than your file.`;
}

/**
 * Say how many rows a table has, beside the input's count when exactly one input table holds rows.
 *
 * @param table The output table.
 * @param inputs Every input table of the run.
 * @returns The figure, the same as a sentence, and the difference.
 * @example describeRows(table, inputs).difference // '24 fewer than your file.'
 */
export function describeRows(table: EvidenceTable, inputs: readonly EvidenceInput[]): RowWording {
  const [only, ...others] = filledTables(inputs);
  const after = rows(table.rowCount, table.rowCountExact);
  if (!only || others.length > 0) return { before: null, after, spoken: `This result has ${after}.`, difference: null };
  const before = rows(only.rowCount, only.rowCountExact);
  return { before: `${only.rowCountExact ? '' : 'at least '}${number(only.rowCount)}`, after, spoken: `${before[0]!.toUpperCase()}${before.slice(1)} in your file, ${after} in this one.`, difference: differenceOf(only, table) };
}

/** One sentence about columns, with the names it introduces. */
export interface ColumnWording { readonly text: string; readonly names: readonly string[]; /** Names left out because there were too many to keep. */ readonly more: number }

/**
 * Say which columns are new and which are not there.
 *
 * @param table The output table.
 * @returns One or two sentences; text that ends in a colon is followed by names.
 * @example describeColumns(table)[0] // { text: 'Added column:', names: ['days_waiting'], more: 0 }
 */
export function describeColumns(table: EvidenceTable): ColumnWording[] {
  if (!table.columns) return [{ text: 'Its columns could not be compared with your data.', names: [], more: 0 }];
  const { added, removed } = table.columns;
  const lines = [
    ...(added.count ? [{ text: added.count === 1 ? 'Added column:' : `Added ${number(added.count)} columns:`, names: added.names, more: added.count - added.names.length }] : []),
    ...(removed?.count ? [{ text: removed.count === 1 ? 'Column not in this result:' : `${number(removed.count)} columns not in this result:`, names: removed.names, more: removed.count - removed.names.length }] : []),
  ];
  return lines.length ? lines : [{ text: removed ? 'Same columns.' : 'All of its columns are in your files.', names: [], more: 0 }];
}

/**
 * Name an input table and its count, for a run that was given several.
 *
 * @param input The input table.
 * @returns One line.
 * @example describeInputTable(input) // 'sales.xlsx, sheet “Q1” (hidden): 40 rows'
 */
export function describeInputTable(input: EvidenceInput): string {
  return `${input.label}${input.sheetName === null ? '' : `, sheet “${input.sheetName}”`}${input.isHidden ? ' (hidden)' : ''}: ${rows(input.rowCount, input.rowCountExact)}`;
}

/**
 * Point out a table with no rows. It may be right, so the sentence does not call it a mistake.
 *
 * @param filename The output's name.
 * @param table The output table.
 * @returns What is empty and what it does have, or null for a table with rows.
 * @example describeEmptyTable('waiting.csv', table)?.headline // 'waiting.csv has no rows.'
 */
export function describeEmptyTable(filename: string, table: EvidenceTable): { headline: string; detail: string } | null {
  if (table.rowCount > 0 || !table.rowCountExact) return null;
  const name = table.sheetName === null ? filename : `${filename}, sheet “${table.sheetName}”,`;
  return { headline: `${name} has no rows.`, detail: `${table.headings === 'unknown' ? 'There is nothing in it.' : 'It has column headings but nothing under them.'} That can be right, if nothing matched what you asked for.` };
}

/**
 * Say why a file has no count.
 *
 * @param state How measuring the file ended.
 * @returns One sentence, or null for a file that was counted or is not a table.
 * @example describeOutputState('unreadable')
 */
export function describeOutputState(state: EvidenceOutput['state']): string | null {
  if (state === 'unreadable') return 'Auto-Mate could not count the rows in this file.';
  return state === 'not_reached' ? 'Auto-Mate stopped counting before it reached this file.' : null;
}

/**
 * Say why a measurement is incomplete.
 *
 * @param evidence Its status and reason.
 * @returns One sentence, or null when everything was measured.
 * @example describeEvidenceGap({ status: 'partial', reason: 'time_limit' })
 */
export function describeEvidenceGap({ status, reason }: Pick<ResultEvidence, 'status' | 'reason'>): string | null {
  if (status === 'measured') return null;
  if (status === 'unavailable') return EVIDENCE_UNAVAILABLE;
  if (reason === 'time_limit') return 'Counting took too long and was stopped, so some counts are missing or are only a minimum.';
  if (reason === 'row_limit') return 'There was too much to count in full, so some counts are missing or are only a minimum.';
  return 'Some files could not be read, so they were not counted.';
}
