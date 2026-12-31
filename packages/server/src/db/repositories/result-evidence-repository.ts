// ---------------------------------------------------------------------------
// Measured facts about a run's outputs (FEAT-117 TASK-008). One set per script
// run. Stored JSON is validated when it is read: a row that no longer parses
// reads as "could not be measured" rather than failing the page that shows it.
// ---------------------------------------------------------------------------

import { Value } from '@sinclair/typebox/value';
import { eq } from 'drizzle-orm';
import { NO_EVIDENCE_FACTS, RepositoryError, ResultEvidenceSchema, type ResultEvidence } from '@automate/core';
import type { DatabaseConnection } from '../client';
import { resultEvidence, scriptRun } from '../schema';

export type ResultEvidenceRow = typeof resultEvidence.$inferSelect;

/** A finished measurement to store. */
export interface NewResultEvidence extends ResultEvidence { readonly scriptRunId: number; readonly durationMs: number }

/** Shape a stored row. @param row The row. @returns Its evidence, or `unavailable`/`internal` when it does not parse. */
export function presentEvidence(row: Pick<ResultEvidenceRow, 'status' | 'reason' | 'evidenceJson'>): ResultEvidence {
  try {
    const evidence: unknown = { status: row.status, reason: row.reason, facts: JSON.parse(row.evidenceJson) };
    if (Value.Check(ResultEvidenceSchema, evidence)) return evidence as ResultEvidence;
  } catch { /* Not JSON: reported below like any other row that does not parse. */ }
  return { status: 'unavailable', reason: 'internal', facts: NO_EVIDENCE_FACTS };
}

/** Exclusive persistence boundary for `result_evidence`. */
export class ResultEvidenceRepository {
  constructor(private readonly connection: DatabaseConnection) {}

  /** Store one run's evidence. @throws RepositoryError when it cannot be saved, or the run already has some. */
  record(input: NewResultEvidence): ResultEvidenceRow {
    try {
      return this.connection.db.insert(resultEvidence).values({ scriptRunId: input.scriptRunId, status: input.status, reason: input.reason, evidenceJson: JSON.stringify(input.facts), durationMs: input.durationMs }).returning().get();
    } catch (cause) {
      throw new RepositoryError('What was measured about the result could not be saved.', cause);
    }
  }

  /** The evidence of an execution's one run, or undefined when nothing was measured. */
  getByExecution(executionId: number): ResultEvidence | undefined {
    try {
      const row = this.connection.db.select({ status: resultEvidence.status, reason: resultEvidence.reason, evidenceJson: resultEvidence.evidenceJson }).from(resultEvidence).innerJoin(scriptRun, eq(resultEvidence.scriptRunId, scriptRun.id)).where(eq(scriptRun.executionId, executionId)).get();
      return row && presentEvidence(row);
    } catch (cause) {
      throw new RepositoryError('What was measured about the result could not be read.', cause);
    }
  }
}
