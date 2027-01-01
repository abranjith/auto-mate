import { and, count, desc, eq, lt, notInArray, sql } from 'drizzle-orm';
import { AutoMateError, MAX_PINNED_APPS, MiniAppChangedError, MiniAppDataConflictError, MiniAppHasOpenChangeError, MiniAppNotFoundError, MiniAppVersionNotFoundError, RepositoryError, TERMINAL_STATUSES, ValidationError } from '@automate/core';
import type { DatabaseConnection } from '../client';
import { execution, miniApp, miniAppData, miniAppTask, miniAppVersion } from '../schema';

type Tx = Parameters<Parameters<DatabaseConnection['db']['transaction']>[0]>[0];
type Reader = Tx | DatabaseConnection['db'];
export type MiniAppRow = typeof miniApp.$inferSelect;
export type MiniAppVersionRow = typeof miniAppVersion.$inferSelect;
export type MiniAppDataRow = typeof miniAppData.$inferSelect;
export interface VersionInput { readonly html: string; readonly sha256: string; readonly byteSize: number; readonly summary: string; readonly sourceExecutionId: number | null; readonly restoredFromVersionNumber?: number }
export interface AppPageOptions { readonly cursor?: number; readonly limit: number }
export interface OpenChange { readonly taskId: number; readonly executionId: number; readonly status: string }

/** Keep `limit` of the `limit + 1` rows that were read, and give the cursor for the rest. */
function pageOf<T>(rows: T[], limit: number, cursorOf: (row: T) => number): { items: T[]; nextCursor: string | null; hasMore: boolean } {
  const items = rows.slice(0, limit);
  const hasMore = rows.length > limit;
  return { items, hasMore, nextCursor: hasMore ? String(cursorOf(items.at(-1)!)) : null };
}

/**
 * The only data access for accepted apps, their versions, their data, and the tasks that change them.
 * Methods that take a `tx` run inside the caller's transaction; the others open their own.
 */
export class MiniAppRepository {
  constructor(private readonly connection: DatabaseConnection, private readonly now: () => Date = () => new Date()) {}

  /** Run several steps together: all of them are kept, or none. */
  transaction<T>(action: (tx: Tx) => T): T {
    return this.guard('The app could not be changed.', () => {
      const result: { value?: T } = {};
      this.connection.db.transaction((tx) => { result.value = action(tx); });
      return result.value as T;
    });
  }

  create(tx: Tx, name: string): MiniAppRow { return tx.insert(miniApp).values({ name, createdAt: this.now(), updatedAt: this.now() }).returning().get(); }

  rename(tx: Tx, appId: number, name: string): void { tx.update(miniApp).set({ name, updatedAt: this.now() }).where(eq(miniApp.id, appId)).run(); }

  /** Add the next version. Existing versions never change. */
  appendVersion(tx: Tx, appId: number, input: VersionInput): MiniAppVersionRow {
    const versionNumber = (this.currentVersion(appId, tx)?.versionNumber ?? 0) + 1;
    const row = tx.insert(miniAppVersion).values({ appId, versionNumber, ...input, createdAt: this.now() }).returning().get();
    tx.update(miniApp).set({ updatedAt: this.now() }).where(eq(miniApp.id, appId)).run();
    return row;
  }

  /** Send a task's accepted results to this app. */
  linkTask(tx: Tx, taskId: number, appId: number): void { tx.insert(miniAppTask).values({ taskId, appId, createdAt: this.now() }).run(); }

  /** The app a task belongs to. `appId` is null once that app is deleted; no row means the task has no app yet. */
  linkOf(taskId: number, reader: Reader = this.connection.db): { readonly appId: number | null } | undefined {
    return this.guard('The app could not be read.', () => reader.select({ appId: miniAppTask.appId }).from(miniAppTask).where(eq(miniAppTask.taskId, taskId)).get());
  }

  getById(id: number): MiniAppRow | undefined { return this.guard('The app could not be read.', () => this.connection.db.select().from(miniApp).where(eq(miniApp.id, id)).get()); }

  /** @throws MiniAppNotFoundError when it does not exist or was deleted. */
  require(id: number): MiniAppRow {
    const row = this.getById(id);
    if (!row) throw new MiniAppNotFoundError();
    return row;
  }

  currentVersion(appId: number, reader: Reader = this.connection.db): MiniAppVersionRow | undefined {
    return this.guard('The app could not be read.', () => reader.select().from(miniAppVersion).where(eq(miniAppVersion.appId, appId)).orderBy(desc(miniAppVersion.versionNumber)).limit(1).get());
  }

  /** Newest app first, each with its current version, without HTML. */
  list({ cursor, limit }: AppPageOptions) {
    return this.guard('The apps could not be read.', () => pageOf(this.connection.db
      .select({ id: miniApp.id, name: miniApp.name, pinnedAt: miniApp.pinnedAt, summary: miniAppVersion.summary, versionNumber: miniAppVersion.versionNumber })
      .from(miniApp).innerJoin(miniAppVersion, and(eq(miniAppVersion.appId, miniApp.id), sql`${miniAppVersion.versionNumber} = (select max(latest.version_number) from mini_app_version latest where latest.app_id = ${miniApp.id})`))
      .where(cursor ? lt(miniApp.id, cursor) : undefined).orderBy(desc(miniApp.id)).limit(limit + 1).all(), limit, (row) => row.id));
  }

  /** An app's versions, newest first, without HTML. The cursor is a version number. */
  listVersions(appId: number, { cursor, limit }: AppPageOptions) {
    return this.guard('The versions could not be read.', () => pageOf(this.connection.db
      .select({ versionNumber: miniAppVersion.versionNumber, summary: miniAppVersion.summary, createdAt: miniAppVersion.createdAt, restoredFrom: miniAppVersion.restoredFromVersionNumber })
      .from(miniAppVersion).where(and(eq(miniAppVersion.appId, appId), cursor ? lt(miniAppVersion.versionNumber, cursor) : undefined)).orderBy(desc(miniAppVersion.versionNumber)).limit(limit + 1).all(), limit, (row) => row.versionNumber));
  }

  /** Copy an earlier version forward as the newest one. */
  restoreVersion(appId: number, versionNumber: number, expectedCurrent: number): MiniAppVersionRow {
    return this.transaction((tx) => {
      const current = this.currentVersion(appId, tx);
      if (!current) throw new MiniAppNotFoundError();
      if (current.versionNumber !== expectedCurrent) throw MiniAppChangedError.sinceOpened();
      if (versionNumber === expectedCurrent) throw new ValidationError('This is already the current version.');
      const earlier = tx.select().from(miniAppVersion).where(and(eq(miniAppVersion.appId, appId), eq(miniAppVersion.versionNumber, versionNumber))).get();
      if (!earlier) throw new MiniAppVersionNotFoundError(versionNumber);
      const { html, sha256, byteSize, summary } = earlier;
      return this.appendVersion(tx, appId, { html, sha256, byteSize, summary, sourceExecutionId: null, restoredFromVersionNumber: versionNumber });
    });
  }

  getData(appId: number): MiniAppDataRow | undefined { return this.guard('The app’s data could not be read.', () => this.connection.db.select().from(miniAppData).where(eq(miniAppData.appId, appId)).get()); }

  /**
   * Replace what the app saved, or clear it with null. The revision is compared and raised in one transaction.
   * @throws MiniAppDataConflictError when another tab saved or cleared first; MiniAppNotFoundError for an unknown app.
   */
  writeData(appId: number, value: { readonly text: string; readonly byteSize: number } | null, expectedRevision: number): MiniAppDataRow {
    return this.guard('The app’s data could not be saved.', () => this.connection.db.transaction((tx) => {
      if (!tx.select({ id: miniApp.id }).from(miniApp).where(eq(miniApp.id, appId)).get()) throw new MiniAppNotFoundError();
      const revision = tx.select({ revision: miniAppData.revision }).from(miniAppData).where(eq(miniAppData.appId, appId)).get()?.revision ?? 0;
      if (revision !== expectedRevision) throw new MiniAppDataConflictError();
      const row = { value: value?.text ?? null, byteSize: value?.byteSize ?? 0, revision: revision + 1, updatedAt: this.now() };
      return tx.insert(miniAppData).values({ appId, ...row }).onConflictDoUpdate({ target: miniAppData.appId, set: row }).returning().get();
    }));
  }

  /** The newest unfinished run of any task that changes this app. */
  findOpenChange(appId: number, reader: Reader = this.connection.db): OpenChange | undefined {
    return this.guard('The app could not be read.', () => reader.select({ taskId: execution.taskId, executionId: execution.id, status: execution.status }).from(miniAppTask)
      .innerJoin(execution, eq(execution.taskId, miniAppTask.taskId)).where(and(eq(miniAppTask.appId, appId), notInArray(execution.status, [...TERMINAL_STATUSES]))).orderBy(desc(execution.id)).limit(1).get());
  }

  /** Delete the app, its versions, and its data. Its tasks stay. @returns How many versions went. */
  delete(appId: number): number {
    return this.transaction((tx) => {
      const versions = tx.select({ value: count() }).from(miniAppVersion).where(eq(miniAppVersion.appId, appId)).get()?.value ?? 0;
      const open = this.findOpenChange(appId, tx);
      if (open) throw new MiniAppHasOpenChangeError(open.executionId);
      if (!tx.delete(miniApp).where(eq(miniApp.id, appId)).returning({ id: miniApp.id }).get()) throw new MiniAppNotFoundError();
      return versions;
    });
  }

  /** Pin or unpin. Repeating either changes nothing, so an app keeps its place. */
  setPinned(appId: number, pinned: boolean): void {
    this.transaction((tx) => {
      const row = tx.select({ pinnedAt: miniApp.pinnedAt }).from(miniApp).where(eq(miniApp.id, appId)).get();
      if (!row) throw new MiniAppNotFoundError();
      if ((row.pinnedAt !== null) === pinned) return;
      if (pinned && this.pinnedCount(tx) >= MAX_PINNED_APPS) throw new ValidationError(`At most ${MAX_PINNED_APPS} apps can be pinned. Unpin one first.`);
      tx.update(miniApp).set({ pinnedAt: pinned ? this.now() : null }).where(eq(miniApp.id, appId)).run();
    });
  }

  /** Every pinned app, most recently pinned first. */
  listPinned(): { id: number; name: string }[] {
    return this.guard('The pinned apps could not be read.', () => this.connection.db.select({ id: miniApp.id, name: miniApp.name }).from(miniApp).where(sql`${miniApp.pinnedAt} is not null`).orderBy(desc(miniApp.pinnedAt), desc(miniApp.id)).limit(MAX_PINNED_APPS).all());
  }

  private pinnedCount(tx: Tx): number { return tx.select({ value: count() }).from(miniApp).where(sql`${miniApp.pinnedAt} is not null`).get()?.value ?? 0; }

  private guard<T>(message: string, action: () => T): T {
    try { return action(); } catch (cause) { if (cause instanceof AutoMateError) throw cause; throw new RepositoryError(message, cause); }
  }
}
