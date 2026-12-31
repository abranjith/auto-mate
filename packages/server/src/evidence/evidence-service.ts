// ---------------------------------------------------------------------------
// Measuring a succeeded run (FEAT-117 TASK-008): the stored profiles say what
// the run was given, the measurer says what it made, and one row keeps both.
//
// `measure` NEVER THROWS. Evidence helps a person judge a result; losing it
// must not lose the result. Input counts come from the stored profile, so a
// script that overwrites its own copy of the file cannot change them.
//
// Logged: ids, status, reason, and duration. Never filenames, column names, or
// row counts, which describe the person's data.
// ---------------------------------------------------------------------------

import { NO_EVIDENCE_FACTS, describeInputs, type InputTable, type ResultEvidence } from '@automate/core';
import type { Logger } from 'pino';
import type { ArtifactRepository } from '../db/repositories/artifact-repository';
import type { ResultEvidenceRepository } from '../db/repositories/result-evidence-repository';
import type { UploadProfileRepository } from '../db/repositories/upload-profile-repository';
import type { ExecutionInputs } from '../execution/execution-inputs';
import type { TableMeasurer } from './table-measurer';

export interface EvidenceServiceDependencies {
  readonly inputs: Pick<ExecutionInputs, 'resolve'>;
  readonly profiles: Pick<UploadProfileRepository, 'listByUpload'>;
  readonly artifacts: Pick<ArtifactRepository, 'listByRun'>;
  readonly evidence: Pick<ResultEvidenceRepository, 'record'>;
  readonly measurer: Pick<TableMeasurer, 'measure'>;
  readonly logger: Pick<Logger, 'info' | 'warn' | 'error'>;
  /** Test seam: milliseconds since some fixed point. */
  readonly clock?: () => number;
}

/** The run to measure, and the person's stop. */
export interface EvidenceRequest { readonly executionId: number; readonly scriptRunId: number; readonly signal: AbortSignal }

/** Measures a run's outputs and stores what it found. */
export class EvidenceService {
  constructor(private readonly deps: EvidenceServiceDependencies) {}

  /**
   * Measure one succeeded run and store the result.
   * @param request The run and the signal that stops it.
   * @returns Once the evidence is stored, or once storing it has failed and been logged. Never rejects.
   */
  async measure({ executionId, scriptRunId, signal }: EvidenceRequest): Promise<void> {
    const clock = this.deps.clock ?? (() => performance.now());
    const started = clock();
    const evidence = await this.collect(executionId, scriptRunId, signal);
    const durationMs = Math.max(0, Math.round(clock() - started));
    try {
      this.deps.evidence.record({ scriptRunId, durationMs, ...evidence });
      this.deps.logger.info({ executionId, scriptRunId, status: evidence.status, reason: evidence.reason, durationMs }, 'result evidence recorded');
    } catch {
      this.deps.logger.error({ executionId, scriptRunId }, 'result evidence could not be saved');
    }
  }

  /** Gather the facts, turning a stop and any failure into an `unavailable` result. */
  private async collect(executionId: number, scriptRunId: number, signal: AbortSignal): Promise<ResultEvidence> {
    try {
      const inputs = this.inputTables(executionId);
      const { status, reason, outputs } = await this.deps.measurer.measure({ artifacts: this.deps.artifacts.listByRun(scriptRunId), inputs, signal });
      signal.throwIfAborted();
      return { status, reason, facts: { version: 1, inputs: describeInputs(inputs), outputs } };
    } catch {
      if (!signal.aborted) this.deps.logger.warn({ executionId, scriptRunId }, 'result could not be measured');
      return { status: 'unavailable', reason: signal.aborted ? 'stopped' : 'internal', facts: NO_EVIDENCE_FACTS };
    }
  }

  /** Every table the run was given, labelled with the person's own filename. */
  private inputTables(executionId: number): InputTable[] {
    return this.deps.inputs.resolve(executionId).flatMap(({ upload }) => this.deps.profiles.listByUpload(upload.id).map((table) => ({ label: upload.originalFilename, table })));
  }
}
