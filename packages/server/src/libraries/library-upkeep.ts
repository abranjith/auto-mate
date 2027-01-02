// Background work for added libraries (FEAT-123). Once an hour it looks for
// two things: sets of saved tasks whose last lookup at OSV is a day old, and
// environments nobody used for 30 days. Starting a task only reads what this
// stored, so nothing a person does waits for it.

import { readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import type { Logger } from 'pino';
import { resolveWithin } from '../config/app-paths';
import type { LibrarySet, LibrarySetRepository } from '../db/repositories/library-set-repository';
import { LIBRARY_FOLDER, lastUsedAt } from '../execution/library-folder';
import type { OsvClient } from './osv-client';

const HOUR_MS = 3_600_000;
export const LOOKUP_EVERY_MS = 24 * HOUR_MS;
export const UNUSED_ENVIRONMENT_MS = 30 * 24 * HOUR_MS;
/** Folders left by a check that was cut off, and ones already set aside to be deleted. */
const CHECK_FOLDER = /^check-/;
const SET_ASIDE = 'old-';

export interface LibraryUpkeepDependencies {
  readonly envsDir: string;
  readonly sets: Pick<LibrarySetRepository, 'listDueForLookup' | 'saveReports'>;
  readonly osv: Pick<OsvClient, 'problems'>;
  /** Whether any run is active. Nothing is removed then, because it may be using an environment. */
  readonly busy: () => boolean;
  readonly logger: Pick<Logger, 'info' | 'warn'>;
  readonly now?: () => Date;
}

/** Looks up saved tasks' libraries once a day and removes environments that are no longer used. */
export class LibraryUpkeep {
  private current: Promise<void> | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly stopping = new AbortController();
  constructor(private readonly deps: LibraryUpkeepDependencies) {}

  /** Do what is due now. Callers at the same time share one pass. It never throws. */
  sweep(): Promise<void> {
    return this.current ??= this.perform().finally(() => { this.current = undefined; });
  }

  /** Look now, and then every hour. */
  start(): void {
    if (this.timer) return;
    void this.sweep();
    this.timer = setInterval(() => { void this.sweep(); }, HOUR_MS);
    this.timer.unref();
  }

  /** Stop the timer and any lookup that is under way. */
  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = undefined; this.stopping.abort(); }

  private async perform(): Promise<void> {
    await this.attempt('removing unused library folders', () => this.removeUnused());
    await this.attempt('looking up the libraries of saved tasks', () => this.lookUp());
  }

  /** Neither job may stop the other, or the application. */
  private async attempt(job: string, action: () => Promise<void>): Promise<void> {
    try { await action(); }
    catch (cause) { if (!this.stopping.signal.aborted) this.deps.logger.warn({ job, code: (cause as { code?: string }).code ?? 'UNKNOWN' }, 'library upkeep did not finish'); }
  }

  /** Ask OSV about each set that is due. When it does not answer, the last answer and its date stay. */
  private async lookUp(): Promise<void> {
    const due = this.deps.sets.listDueForLookup(new Date(this.now() - LOOKUP_EVERY_MS));
    for (const set of due) await this.attempt(`looking up library set ${set.id}`, () => this.lookUpOne(set));
  }

  private async lookUpOne(set: LibrarySet): Promise<void> {
    const found = await this.deps.osv.problems(set.records, this.stopping.signal);
    const reports = [...found].filter(([, problems]) => problems.length > 0).map(([name, problems]) => ({ name, problems }));
    this.deps.sets.saveReports(set.id, reports, new Date(this.now()));
    this.deps.logger.info({ librarySetId: set.id, libraryCount: set.records.length, reportedCount: reports.length }, 'libraries of a saved task looked up');
  }

  /** Delete what is no longer needed. The set itself stays stored, so an environment can be built again. */
  private async removeUnused(): Promise<void> {
    for (const name of this.folders()) await this.attempt(`removing library folder ${name}`, () => this.removeIfUnused(name));
  }

  private async removeIfUnused(name: string): Promise<void> {
    if (name.startsWith(SET_ASIDE)) await rm(this.folder(name), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    else if (this.isUnused(name)) await this.remove(name);
  }

  private folders(): string[] {
    try { return readdirSync(this.deps.envsDir); }
    catch (cause) { if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return []; throw cause; }
  }

  private isUnused(name: string): boolean {
    if (CHECK_FOLDER.test(name)) return this.now() - statSync(this.folder(name)).mtimeMs > HOUR_MS;
    return LIBRARY_FOLDER.test(name) && !this.deps.busy() && this.now() - lastUsedAt(this.folder(name)) > UNUSED_ENVIRONMENT_MS;
  }

  /**
   * Move a folder aside in one step, then delete it. A run that starts while
   * files are being deleted finds no folder, and builds a complete new one.
   */
  private async remove(name: string): Promise<void> {
    const aside = this.folder(`${SET_ASIDE}${name}`);
    rmSync(aside, { recursive: true, force: true });
    renameSync(this.folder(name), aside);
    await rm(aside, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    this.deps.logger.info({ folder: name }, 'unused library folder removed');
  }

  private folder(name: string): string { return resolveWithin(this.deps.envsDir, path.basename(name)); }
  private now(): number { return (this.deps.now?.() ?? new Date()).getTime(); }
}
