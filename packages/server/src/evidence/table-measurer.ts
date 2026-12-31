// ---------------------------------------------------------------------------
// Counting what a run made (FEAT-117 TASK-007): CSV and XLSX outputs stream
// through the upload readers, and rows are counted by `profileTable`'s rule, so
// "rows" means the same for an output as for the file the person gave.
//
// Only counts, headings, and the first row of a table without headings are held
// in memory. The row and time budgets cover the whole run: when one is spent,
// the current table reports a minimum and the rest are `not_reached`.
//
// Paths come from the artifact row the application wrote, never from a name the
// script chose. Nothing read here is logged.
// ---------------------------------------------------------------------------

import { access } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import { EmptyFileError, cellText, classifyCell, compareTable, isBlankRow, type CellValue, type CountedTable, type EvidenceOutput, type EvidenceReason, type EvidenceStatus, type EvidenceTable, type InputTable } from '@automate/core';
import { resolveWithin } from '../config/app-paths';
import type { ArtifactRow } from '../db/repositories/artifact-repository';
import { openCsv } from '../ingestion/csv-reader';
import { openWorkbook } from '../ingestion/xlsx-reader';

/** Limits on one run's measurement. */
export interface MeasureLimits {
  /** Rows read across all outputs, blank ones included. */
  readonly maxRows: number;
  readonly timeoutMs: number;
  readonly maxSheets: number;
  readonly maxInflatedBytes: number;
}

export interface TableMeasurerDependencies {
  /** The data root that artifact paths are relative to. */
  readonly root: string;
  readonly limits: MeasureLimits;
  /** Test seam: a signal that aborts when the time is up. */
  readonly deadline?: (timeoutMs: number) => Deadline;
  /** Test seam: how to open a file's byte stream. */
  readonly openStream?: (filePath: string) => Readable;
}

/** The time limit as a signal, and how to stop its timer. */
export interface Deadline { readonly signal: AbortSignal; readonly clear: () => void }

export interface MeasureRequest {
  readonly artifacts: readonly Pick<ArtifactRow, 'id' | 'filename' | 'filePath' | 'type'>[];
  readonly inputs: readonly InputTable[];
  readonly signal: AbortSignal;
}

/** The outputs' facts, and whether all of them could be measured. */
export interface Measurement { readonly status: EvidenceStatus; readonly reason: EvidenceReason | null; readonly outputs: EvidenceOutput[] }

/** One table's rows as a reader hands them over. */
interface TableRows { readonly sheetName: string | null; readonly header: readonly CellValue[] | null; readonly width: number; readonly rows: AsyncIterable<readonly CellValue[]> }
/** What one run's measurement has used and run into. */
interface Progress { rowsLeft: number; readonly deadline: AbortSignal; readonly signal: AbortSignal; readonly problems: Set<EvidenceReason> }

/** Problems from the most to the least important to tell the person about. */
const REASON_ORDER: readonly EvidenceReason[] = ['time_limit', 'row_limit', 'unreadable_file'];

function startDeadline(timeoutMs: number): Deadline {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Measuring took too long.')), timeoutMs);
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}

/** Whether a budget is spent, so nothing more should be opened. */
const isSpent = (progress: Progress) => progress.deadline.aborted || progress.problems.has('row_limit');

/** Count one table's rows until it ends or a budget does. A read that fails for any other reason throws. */
async function countTable(source: TableRows, progress: Progress): Promise<CountedTable> {
  let rowCount = 0;
  let exact = true;
  let width = source.width;
  let firstRow: CountedTable['firstRow'] = null;
  try {
    for await (const row of source.rows) {
      progress.signal.throwIfAborted();
      if (progress.deadline.aborted) { exact = false; break; }
      if (progress.rowsLeft === 0) { progress.problems.add('row_limit'); exact = false; break; }
      progress.rowsLeft -= 1;
      if (isBlankRow(row)) continue;
      rowCount += 1;
      if (source.header || firstRow) continue;
      firstRow = { cells: row.map(cellText), isText: row.every((cell) => isBlankRow([cell]) || classifyCell(cell) === 'string') };
      width = Math.max(width, row.length);
    }
  } catch (cause) {
    // The deadline tears the stream down; what was counted until then is still a minimum.
    if (progress.signal.aborted || !progress.deadline.aborted) throw cause;
    exact = false;
  }
  if (progress.deadline.aborted) exact = false;
  return { sheetName: source.sheetName, header: source.header?.map(cellText) ?? null, firstRow, rowCount, rowCountExact: exact, columnCount: width };
}

/** Measures a run's output tables and compares each with the run's inputs. */
export class TableMeasurer {
  constructor(private readonly deps: TableMeasurerDependencies) {}

  /**
   * Measure every output of one run.
   * @param request The registered outputs, the input tables, and the person's stop.
   * @returns Facts for every output, in order. A file that cannot be read is reported, not thrown.
   * @throws The signal's reason when the person stops the run.
   */
  async measure(request: MeasureRequest): Promise<Measurement> {
    const deadline = (this.deps.deadline ?? startDeadline)(this.deps.limits.timeoutMs);
    const progress: Progress = { rowsLeft: this.deps.limits.maxRows, deadline: deadline.signal, signal: request.signal, problems: new Set() };
    const outputs: EvidenceOutput[] = [];
    try {
      for (const artifact of request.artifacts) {
        request.signal.throwIfAborted();
        outputs.push(await this.measureOutput(artifact, request.inputs, progress));
      }
    } finally {
      deadline.clear();
    }
    return { ...conclude(outputs, progress), outputs };
  }

  private async measureOutput(artifact: MeasureRequest['artifacts'][number], inputs: readonly InputTable[], progress: Progress): Promise<EvidenceOutput> {
    const output = (state: EvidenceOutput['state'], tables: EvidenceTable[] = []): EvidenceOutput => ({ artifactId: artifact.id, filename: artifact.filename, state, tables });
    if (artifact.type !== 'csv' && artifact.type !== 'xlsx') return output('not_a_table');
    if (isSpent(progress)) return output('not_reached');
    if (progress.rowsLeft === 0) { progress.problems.add('row_limit'); return output('not_reached'); }
    try {
      const file = resolveWithin(this.deps.root, ...artifact.filePath.split('/'));
      // The workbook reader never settles for a file that is gone, so find out first.
      await access(file);
      const counted = artifact.type === 'csv' ? await this.countCsv(file, progress) : await this.countWorkbook(file, progress);
      return output('measured', counted.map((table) => compareTable(table, inputs)));
    } catch (cause) {
      if (progress.signal.aborted) throw progress.signal.reason ?? cause;
      if (progress.deadline.aborted) return output('not_reached');
      progress.problems.add('unreadable_file');
      return output('unreadable');
    }
  }

  /** The reader options both formats share: either signal closes the file. */
  private readerOptions(progress: Progress) {
    return { signal: AbortSignal.any([progress.signal, progress.deadline]), ...(this.deps.openStream ? { openStream: this.deps.openStream } : {}) };
  }

  private async countCsv(file: string, progress: Progress): Promise<CountedTable[]> {
    let table: Awaited<ReturnType<typeof openCsv>>;
    try {
      table = await openCsv(file, { ...this.readerOptions(progress), maxRows: Number.POSITIVE_INFINITY });
    } catch (cause) {
      if (cause instanceof EmptyFileError) return [{ sheetName: null, header: null, firstRow: null, rowCount: 0, rowCountExact: true, columnCount: 0 }];
      throw cause;
    }
    try { return [await countTable({ sheetName: null, header: table.header, width: table.header?.length ?? 0, rows: table.rows }, progress)]; } finally { table.close(); }
  }

  private async countWorkbook(file: string, progress: Progress): Promise<CountedTable[]> {
    const { maxSheets, maxInflatedBytes } = this.deps.limits;
    const workbook = openWorkbook(file, { ...this.readerOptions(progress), maxSheets, maxInflatedBytes });
    const tables: CountedTable[] = [];
    try {
      for await (const sheet of workbook.sheets) {
        tables.push(await countTable({ sheetName: sheet.name, header: sheet.header, width: Math.max(sheet.header?.length ?? 0, sheet.expectedWidth), rows: sheet.rows }, progress));
        if (isSpent(progress)) break;
      }
    } catch (cause) {
      // Sheets already counted stay counted when only the time ran out.
      if (progress.signal.aborted || !progress.deadline.aborted || tables.length === 0) throw cause;
    } finally {
      workbook.close();
    }
    if (workbook.facts.notes.some(({ code }) => code === 'sheet_cap_reached')) progress.problems.add('row_limit');
    return tables;
  }
}

/** `unavailable` when there were tables and none could be measured; `partial` when only some were. */
function conclude(outputs: readonly EvidenceOutput[], progress: Progress): Pick<Measurement, 'status' | 'reason'> {
  const tables = outputs.filter(({ state }) => state !== 'not_a_table');
  const incomplete = tables.some((output) => output.state !== 'measured' || output.tables.some(({ rowCountExact }) => !rowCountExact));
  if (incomplete && progress.deadline.aborted) progress.problems.add('time_limit');
  const reason = REASON_ORDER.find((candidate) => progress.problems.has(candidate)) ?? null;
  if (!reason) return { status: 'measured', reason: null };
  return { status: tables.some(({ state }) => state === 'measured') ? 'partial' : 'unavailable', reason };
}
