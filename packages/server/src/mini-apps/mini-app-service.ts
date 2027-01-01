// What a person does with an app (FEAT-125): check it, keep it, look after it.
//
// Nothing here opens an AI session, and nothing here logs HTML, a name, a
// summary, a request, or what the app saved.

import {
  AutoMateError, ERROR_CODES, ExecutionNotFoundError, MAX_APP_DATA_BYTES, MiniAppChangedError, MiniAppDataTooLargeError, MiniAppNotCheckedError, MiniAppNotFoundError, ReviewNotPendingError, ValidationError,
  appNameProblem, utf8ByteLength, type AppCandidate, type AppData, type AppDetail, type DeleteAppResponse, type OpenCheckRequest, type SaveAppDataResponse,
} from '@automate/core';
import type { Logger } from 'pino';
import type { ExecutionRepository, ExecutionRow } from '../db/repositories/execution-repository';
import type { MiniAppCandidateRepository, MiniAppCandidateRow } from '../db/repositories/mini-app-candidate-repository';
import type { AppPageOptions, MiniAppRepository } from '../db/repositories/mini-app-repository';
import { presentCandidate, presentData, presentDetail, presentListItem, presentSaved, presentVersion } from './presenters';

export interface MiniAppServiceDependencies {
  readonly apps: MiniAppRepository;
  readonly candidates: MiniAppCandidateRepository;
  readonly executions: ExecutionRepository;
  readonly logger: Pick<Logger, 'info' | 'debug'>;
}
/** The version an accepted run became. */
export interface SavedApp { readonly appId: number; readonly versionNumber: number }

const notFound = (message: string) => new AutoMateError(ERROR_CODES.NOT_FOUND, message);

/** Checks, keeps, and looks after apps. */
export class MiniAppService {
  constructor(private readonly deps: MiniAppServiceDependencies) {}

  /** The file a run made, without its HTML. @throws NOT_FOUND when the run made none. */
  candidate(executionId: number): AppCandidate {
    const { run, row } = this.requireCandidate(executionId);
    const appId = this.deps.apps.linkOf(run.taskId)?.appId ?? null;
    const current = appId === null ? undefined : this.deps.apps.currentVersion(appId);
    return presentCandidate(row, appId === null ? null : this.deps.apps.getById(appId) ?? null, (current?.versionNumber ?? null) !== row.baseVersionNumber);
  }

  candidateHtml(executionId: number): string { return this.requireCandidate(executionId).row.html; }

  /** Store whether the app opened without errors. The digest proves that the check was about this file. */
  recordOpenCheck(executionId: number, { sha256, result, problem }: OpenCheckRequest): AppCandidate {
    const { run, row } = this.requireCandidate(executionId);
    if (run.status !== 'awaiting_review') throw new ReviewNotPendingError(executionId, run.status);
    if (row.sha256 !== sha256) throw new ValidationError('This check was for another version of the app. Reload the page.');
    if ((result === 'failed') !== (problem !== undefined)) throw new ValidationError('A failed check needs its problem, and a passed one has none.');
    this.deps.candidates.recordOpenCheck(row.id, result, problem ?? null);
    this.deps.logger.info({ executionId, result, ...(problem ? { problem: problem.kind } : {}) }, 'app opening checked');
    return this.candidate(executionId);
  }

  /**
   * Keep the app a run made and mark the run as accepted, together or not at all.
   * @param name What the person typed. Without it, an existing app keeps its name and a new one gets the AI's.
   * @returns The new version, or null when this run made no app.
   */
  accept(executionId: number, name?: string): SavedApp | null {
    const row = this.deps.candidates.findPassed(executionId);
    if (!row) return null;
    const problem = name === undefined ? null : appNameProblem(name);
    if (problem) throw new ValidationError(problem);
    if (row.openCheck !== 'passed') throw new MiniAppNotCheckedError();
    const taskId = this.deps.executions.getById(executionId)!.taskId;
    const saved = this.deps.apps.transaction((tx) => {
      const appId = this.targetApp(tx, taskId, row, name?.trim());
      const { html, sha256, byteSize, summary } = row;
      const version = this.deps.apps.appendVersion(tx, appId, { html, sha256, byteSize, summary, sourceExecutionId: executionId });
      this.deps.executions.markReviewed(executionId, 'accepted', null);
      return { appId, versionNumber: version.versionNumber };
    });
    this.deps.logger.info({ executionId, ...saved, byteSize: row.byteSize }, 'app accepted');
    return saved;
  }

  /** The app this task changes, or a new one. */
  private targetApp(tx: Parameters<Parameters<MiniAppRepository['transaction']>[0]>[0], taskId: number, row: MiniAppCandidateRow, name: string | undefined): number {
    const link = this.deps.apps.linkOf(taskId, tx);
    if (!link) {
      const app = this.deps.apps.create(tx, name ?? row.name);
      this.deps.apps.linkTask(tx, taskId, app.id);
      return app.id;
    }
    if (link.appId === null) throw new MiniAppNotFoundError();
    if (this.deps.apps.currentVersion(link.appId, tx)?.versionNumber !== row.baseVersionNumber) throw MiniAppChangedError.sinceTheRun();
    if (name !== undefined) this.deps.apps.rename(tx, link.appId, name);
    return link.appId;
  }

  list(options: AppPageOptions) {
    const page = this.deps.apps.list(options);
    return { ...page, items: page.items.map(presentListItem) };
  }

  detail(appId: number): AppDetail {
    const app = this.deps.apps.require(appId);
    return presentDetail(app, this.requireVersion(appId), this.deps.apps.getData(appId), this.deps.apps.findOpenChange(appId));
  }

  html(appId: number): string { return this.requireVersion(appId).html; }

  versions(appId: number, options: AppPageOptions) {
    this.deps.apps.require(appId);
    const page = this.deps.apps.listVersions(appId, options);
    return { ...page, items: page.items.map(presentVersion) };
  }

  /** Copy an earlier version forward. What the app saved stays as it is. */
  restore(appId: number, versionNumber: number, expectedCurrent: number): AppDetail {
    const version = this.deps.apps.restoreVersion(appId, versionNumber, expectedCurrent);
    this.deps.logger.info({ appId, versionNumber: version.versionNumber, restoredFrom: versionNumber }, 'app version restored');
    return this.detail(appId);
  }

  data(appId: number): AppData {
    this.deps.apps.require(appId);
    return presentData(this.deps.apps.getData(appId));
  }

  /** Keep one JSON value for the app. The server measures it, whatever the page says. */
  saveData(appId: number, value: unknown, expectedRevision: number): SaveAppDataResponse {
    const text = JSON.stringify(value);
    const byteSize = utf8ByteLength(text);
    if (byteSize > MAX_APP_DATA_BYTES) throw new MiniAppDataTooLargeError();
    const saved = presentSaved(this.deps.apps.writeData(appId, { text, byteSize }, expectedRevision));
    this.deps.logger.debug({ appId, byteSize }, 'app data saved');
    return saved;
  }

  /** The stored value as readable JSON, and the app's name for the file. @throws NOT_FOUND when nothing is stored. */
  exportData(appId: number): { readonly name: string; readonly text: string } {
    const app = this.deps.apps.require(appId);
    const value = this.deps.apps.getData(appId)?.value ?? null;
    if (value === null) throw notFound('Nothing is saved in this app yet.');
    return { name: app.name, text: `${JSON.stringify(JSON.parse(value), null, 2)}\n` };
  }

  /** Clear what the app saved. The revision goes up, so an open tab cannot write the old data back. */
  clearData(appId: number, expectedRevision: number): SaveAppDataResponse {
    const saved = presentSaved(this.deps.apps.writeData(appId, null, expectedRevision));
    this.deps.logger.info({ appId }, 'app data cleared');
    return saved;
  }

  /** Delete the app, its versions, and its data. Conversations about it stay in History. */
  delete(appId: number): DeleteAppResponse {
    const versions = this.deps.apps.delete(appId);
    this.deps.logger.info({ appId, versions }, 'app deleted');
    return { appId, versions };
  }

  setPinned(appId: number, pinned: boolean): AppDetail {
    this.deps.apps.setPinned(appId, pinned);
    return this.detail(appId);
  }

  pinned() { return { items: this.deps.apps.listPinned() }; }

  private requireVersion(appId: number) {
    const version = this.deps.apps.currentVersion(appId);
    if (!version) throw new MiniAppNotFoundError();
    return version;
  }

  private requireCandidate(executionId: number): { run: ExecutionRow; row: MiniAppCandidateRow } {
    const run = this.deps.executions.getById(executionId);
    if (!run) throw new ExecutionNotFoundError(executionId);
    const row = this.deps.candidates.findPassed(executionId);
    if (!row) throw notFound('This run made no app.');
    return { run, row };
  }
}
