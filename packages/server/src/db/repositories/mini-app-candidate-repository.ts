import { and, eq, max, sql } from 'drizzle-orm';
import { AutoMateError, RepositoryError, boundAppProblem, type AppProblem, type AppRule } from '@automate/core';
import type { DatabaseConnection } from '../client';
import { miniAppCandidate } from '../schema';

export type MiniAppCandidateRow = typeof miniAppCandidate.$inferSelect;
export interface CandidateInput {
  readonly executionId: number;
  readonly status: 'refused' | 'passed';
  readonly name: string;
  readonly summary: string;
  /** Empty for a file over the size limit. */
  readonly html: string;
  readonly sha256: string;
  readonly byteSize: number;
  readonly problems: readonly AppRule[];
  readonly baseVersionNumber: number | null;
}

/** The only data access for files the AI submitted. Its row count is the run's attempt count, so a restart cannot reset it. */
export class MiniAppCandidateRepository {
  constructor(private readonly connection: DatabaseConnection, private readonly now: () => Date = () => new Date()) {}

  /** Store one submission under the next attempt number. */
  add(input: CandidateInput): MiniAppCandidateRow {
    return this.guard('The app could not be stored.', () => {
      const last = this.connection.db.select({ value: max(miniAppCandidate.attempt) }).from(miniAppCandidate).where(eq(miniAppCandidate.executionId, input.executionId)).get()?.value ?? 0;
      return this.connection.db.insert(miniAppCandidate).values({ ...input, attempt: last + 1, problems: JSON.stringify(input.problems) }).returning().get();
    });
  }

  /** Submissions of a run, refused ones included. */
  countUsed(executionId: number): number {
    return this.guard('The app could not be read.', () => this.connection.db.select({ value: sql<number>`count(*)` }).from(miniAppCandidate).where(eq(miniAppCandidate.executionId, executionId)).get()?.value ?? 0);
  }

  /** The run's one file that passed the check. */
  findPassed(executionId: number): MiniAppCandidateRow | undefined {
    return this.guard('The app could not be read.', () => this.connection.db.select().from(miniAppCandidate).where(and(eq(miniAppCandidate.executionId, executionId), sql`${miniAppCandidate.status} = 'passed'`)).get());
  }

  /** Store whether the app opened without errors in the person's browser. Only the safe parts of a problem are kept. */
  recordOpenCheck(id: number, result: 'passed' | 'failed', problem: AppProblem | null): void {
    this.guard('The check could not be stored.', () => this.connection.db.update(miniAppCandidate)
      .set({ openCheck: result, openProblem: problem ? JSON.stringify(boundAppProblem(problem)) : null, checkedAt: this.now() })
      .where(eq(miniAppCandidate.id, id)).run());
  }

  private guard<T>(message: string, action: () => T): T {
    try { return action(); } catch (cause) { if (cause instanceof AutoMateError) throw cause; throw new RepositoryError(message, cause); }
  }
}
