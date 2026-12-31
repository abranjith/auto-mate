// ---------------------------------------------------------------------------
// Registered run outputs (FEAT-109 TASK-002).
//
// A run's artifacts appear together or not at all: `insertMany` writes every
// row in ONE transaction. Ids are allocated explicitly by `allocateIds`
// because the id is part of the stored file path
// (`artifacts/{taskId}/{id}{ext}`), so the file can be moved to its final
// name before the row exists. Allocation, the moves, and the insert run
// synchronously in one turn of the event loop, so two runs settling at once
// cannot be handed the same id.
//
// There is deliberately no method that deletes one artifact: retention is the
// life of the task (D12), and the results library (FEAT-120) lists outputs
// and marks favorites without changing how long they are kept. Rows go by cascade from `task`, `execution`, or
// `script_run`; the files go by `ArtifactSweeper`.
// ---------------------------------------------------------------------------

import { and, asc, count, desc, eq, gte, inArray, lt, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { AutoMateError, RepositoryError, type ArtifactType } from '@automate/core';
import type { DatabaseConnection } from '../client';
import { escapeLike } from '../like-sql';
import { RUN_NUMBER_SQL } from '../run-number-sql';
import { artifact, execution, task } from '../schema';

export type ArtifactRow = typeof artifact.$inferSelect;
/** A row to insert, with its pre-allocated id. */
export type NewArtifactRow = typeof artifact.$inferInsert & { readonly id: number };

/** Which outputs to list. Everything given must match; `from` is included and `before` is not, in seconds since 1970. */
export interface ArtifactFilter {
  readonly q?: string;
  readonly types?: readonly ArtifactType[];
  /** True lists only marked outputs. */
  readonly favorites?: boolean;
  readonly from?: number;
  readonly before?: number;
}
/** One output with what is needed to say where it came from. */
export interface ArtifactWithOrigin {
  readonly artifact: ArtifactRow;
  readonly taskName: string;
  readonly runNumber: number;
  readonly status: string;
  readonly errorCode: string | null;
}

/** `RUN_NUMBER_SQL` names the run `e`. */
const run = alias(execution, 'e');

/** Match the words, literally, anywhere in what an output or its task is called. */
function matching(q: string): SQL {
  const pattern = `%${escapeLike(q)}%`;
  return sql`(${sql.join([artifact.title, artifact.filename, artifact.description, task.name].map((column) => sql`${column} like ${pattern} escape '\\'`), sql` or `)})`;
}

/** Exclusive persistence boundary for `artifact`. */
export class ArtifactRepository {
  constructor(private readonly connection: DatabaseConnection) {}

  /**
   * The next `count` ids, above every id ever issued (AUTOINCREMENT never reuses one).
   * Not a reservation: call it and `insertMany` in the same synchronous section.
   * @param howMany How many ids to allocate.
   * @returns Consecutive ids.
   */
  allocateIds(howMany: number): number[] {
    const issued = this.read(() => {
      const sequence = this.connection.client.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'artifact'").get() as { seq: number } | undefined;
      const max = this.connection.db.select({ max: sql<number | null>`max(${artifact.id})` }).from(artifact).get();
      return Math.max(sequence?.seq ?? 0, max?.max ?? 0);
    });
    return Array.from({ length: howMany }, (_, index) => issued + index + 1);
  }

  /**
   * Insert a run's artifacts atomically.
   * @param rows Rows with pre-allocated ids.
   * @returns The stored rows, in input order.
   * @throws RepositoryError when any row violates a constraint; nothing is written in that case.
   */
  insertMany(rows: readonly NewArtifactRow[]): ArtifactRow[] {
    if (rows.length === 0) return [];
    try {
      return this.connection.db.transaction((tx) => rows.map((row) => tx.insert(artifact).values(row).returning().get()));
    } catch (cause) {
      if (cause instanceof AutoMateError) throw cause;
      throw new RepositoryError('The run\'s output files could not be recorded.', cause);
    }
  }

  getById(id: number): ArtifactRow | undefined {
    return this.read(() => this.connection.db.select().from(artifact).where(eq(artifact.id, id)).get());
  }

  /** A run's list: declared files first, each group in id order. */
  listByExecution(executionId: number): ArtifactRow[] {
    return this.read(() => this.connection.db.select().from(artifact).where(eq(artifact.executionId, executionId)).orderBy(desc(artifact.declared), asc(artifact.id)).all());
  }

  listByRun(scriptRunId: number): ArtifactRow[] {
    return this.read(() => this.connection.db.select().from(artifact).where(eq(artifact.scriptRunId, scriptRunId)).orderBy(desc(artifact.declared), asc(artifact.id)).all());
  }

  listByTask(taskId: number): ArtifactRow[] {
    return this.read(() => this.connection.db.select().from(artifact).where(eq(artifact.taskId, taskId)).orderBy(asc(artifact.id)).all());
  }

  /**
   * One page of every task's outputs, newest first. Ids only increase, so id order is also date order.
   * @param options The page, by the last id already seen, and the filters.
   * @returns At most `limit` outputs, and whether more match.
   */
  listAcrossTasks({ cursor, limit, q, types, favorites, from, before }: ArtifactFilter & { readonly cursor?: number; readonly limit: number }): { items: ArtifactWithOrigin[]; hasMore: boolean } {
    const where = and(
      cursor === undefined ? undefined : lt(artifact.id, cursor),
      q ? matching(q) : undefined,
      types ? inArray(artifact.type, [...types]) : undefined,
      favorites ? eq(artifact.favorite, true) : undefined,
      from === undefined ? undefined : gte(artifact.registeredAt, new Date(from * 1000)),
      before === undefined ? undefined : lt(artifact.registeredAt, new Date(before * 1000)),
    );
    const rows = this.read(() => this.connection.db
      .select({ artifact, taskName: task.name, runNumber: sql<number>`${sql.raw(RUN_NUMBER_SQL)}`, status: run.status, errorCode: run.errorCode })
      .from(artifact).innerJoin(task, eq(task.id, artifact.taskId)).innerJoin(run, eq(run.id, artifact.executionId))
      .where(where).orderBy(desc(artifact.id)).limit(limit + 1).all());
    return { items: rows.slice(0, limit), hasMore: rows.length > limit };
  }

  /**
   * Mark an output, or take the mark away.
   * @param id The output.
   * @param favorite The state to set.
   * @returns The stored row, or nothing for an unknown id.
   * @throws RepositoryError when it could not be written.
   */
  setFavorite(id: number, favorite: boolean): ArtifactRow | undefined {
    try { return this.connection.db.update(artifact).set({ favorite }).where(eq(artifact.id, id)).returning().get(); }
    catch (cause) { throw new RepositoryError('The favorite could not be saved.', cause); }
  }

  countByTask(taskId: number): number {
    return this.read(() => this.connection.db.select({ n: count() }).from(artifact).where(eq(artifact.taskId, taskId)).get()?.n ?? 0);
  }

  private read<T>(action: () => T): T {
    try { return action(); } catch (cause) { throw new RepositoryError('The run\'s output files could not be read.', cause); }
  }
}
