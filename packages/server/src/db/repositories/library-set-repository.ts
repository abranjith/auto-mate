import { and, eq, inArray, isNotNull, isNull, lte, or } from 'drizzle-orm';
import { Value } from '@sinclair/typebox/value';
import { LibraryRecordsSchema, LibraryReportsSchema, RepositoryError, type LibraryRecord, type LibraryReports } from '@automate/core';
import type { DatabaseConnection } from '../client';
import { librarySet, templateRevision } from '../schema';

type LibrarySetRow = typeof librarySet.$inferSelect;
/** One exact combination of included and added libraries. */
export interface LibrarySet {
  readonly id: number;
  /** SHA-256 over the project file and the lock. */
  readonly digest: string;
  /** Normalized names that were asked for, in order. */
  readonly requested: readonly string[];
  readonly pyproject: string;
  readonly lockText: string;
  /** What the checks found about each added library. */
  readonly records: readonly LibraryRecord[];
  /** What the last daily lookup said, or null when there was none yet. */
  readonly lookup: { readonly reports: LibraryReports; readonly at: Date } | null;
}
export type NewLibrarySet = Omit<LibrarySet, 'id' | 'lookup'>;

/** Exclusive persistence boundary for `library_set` (FEAT-123). */
export class LibrarySetRepository {
  constructor(private readonly connection: DatabaseConnection) {}

  /** Store a set, or return the one that is already the same. Newer check results replace older ones. */
  save(input: NewLibrarySet): LibrarySet {
    const checks = JSON.stringify(input.records);
    try {
      return view(this.connection.db.insert(librarySet)
        .values({ digest: input.digest, requested: JSON.stringify(input.requested), pyproject: input.pyproject, lockText: input.lockText, checks })
        .onConflictDoUpdate({ target: librarySet.digest, set: { checks } }).returning().get());
    } catch (cause) { throw new RepositoryError('The added libraries could not be saved.', cause); }
  }

  /** Read one set. */
  getById(id: number): LibrarySet | undefined {
    return this.read(() => this.connection.db.select().from(librarySet).where(eq(librarySet.id, id)).get());
  }

  /** Sets that a saved task uses, in any of its revisions, and that were not looked up since `before`. */
  listDueForLookup(before: Date): LibrarySet[] {
    try {
      const used = this.connection.db.select({ id: templateRevision.librarySetId }).from(templateRevision).where(isNotNull(templateRevision.librarySetId));
      return this.connection.db.select().from(librarySet).where(and(inArray(librarySet.id, used), or(isNull(librarySet.warningsCheckedAt), lte(librarySet.warningsCheckedAt, before)))).orderBy(librarySet.id).all().map(view);
    } catch (cause) { throw new RepositoryError('The added libraries could not be read.', cause); }
  }

  /** Replace the last lookup's answer. */
  saveReports(id: number, reports: LibraryReports, at: Date): void {
    try { this.connection.db.update(librarySet).set({ warnings: JSON.stringify(reports), warningsCheckedAt: at }).where(eq(librarySet.id, id)).run(); }
    catch (cause) { throw new RepositoryError('The library reports could not be saved.', cause); }
  }

  private read(action: () => LibrarySetRow | undefined): LibrarySet | undefined {
    try { const row = action(); return row && view(row); } catch (cause) { throw new RepositoryError('The added libraries could not be read.', cause); }
  }
}

/** Turn a row into the stored set. @throws when its JSON is not what was stored. */
function view(row: LibrarySetRow): LibrarySet {
  const lookup = row.warnings !== null && row.warningsCheckedAt !== null ? { reports: Value.Decode(LibraryReportsSchema, JSON.parse(row.warnings)), at: row.warningsCheckedAt } : null;
  return { id: row.id, lookup, digest: row.digest, requested: JSON.parse(row.requested) as string[], pyproject: row.pyproject, lockText: row.lockText, records: Value.Decode(LibraryRecordsSchema, JSON.parse(row.checks)) };
}
