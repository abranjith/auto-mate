import { asc, eq } from 'drizzle-orm';
import { RepositoryError } from '@automate/core';
import type { DatabaseConnection } from '../client';
import { allowedLibrary } from '../schema';

export type AllowedLibraryRow = typeof allowedLibrary.$inferSelect;

/** Exclusive persistence boundary for `allowed_library`: what the person agreed to add (FEAT-123). */
export class AllowedLibraryRepository {
  constructor(private readonly connection: DatabaseConnection, private readonly now: () => Date = () => new Date()) {}

  /** Remember an agreement. Agreeing again keeps one row and takes the newer origin and date. */
  allow(name: string, origin: string | null): void {
    const allowedAt = this.now();
    this.run(() => this.connection.db.insert(allowedLibrary).values({ name, origin, allowedAt }).onConflictDoUpdate({ target: allowedLibrary.name, set: { origin, allowedAt } }).run());
  }

  /** The agreement for one normalized name. */
  find(name: string): AllowedLibraryRow | undefined {
    return this.run(() => this.connection.db.select().from(allowedLibrary).where(eq(allowedLibrary.name, name)).get());
  }

  /** Every agreement, by name. */
  list(): AllowedLibraryRow[] {
    return this.run(() => this.connection.db.select().from(allowedLibrary).orderBy(asc(allowedLibrary.name)).all());
  }

  /** Forget an agreement, so that the app asks again. @returns Whether there was one. */
  remove(name: string): boolean {
    return this.run(() => this.connection.db.delete(allowedLibrary).where(eq(allowedLibrary.name, name)).returning().all().length > 0);
  }

  private run<T>(action: () => T): T {
    try { return action(); } catch (cause) { throw new RepositoryError('The allowed libraries could not be read or saved.', cause); }
  }
}
