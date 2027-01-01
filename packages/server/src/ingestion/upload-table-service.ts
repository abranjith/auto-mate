// Shows an attached file as a table (FEAT-124 TASK-006). Viewing is local: this
// reads the file for the person's own browser. It builds no disclosure payload,
// opens no provider session, and changes nothing about what may be sent.
import { statSync } from 'node:fs';
import { UploadFileMissingError, UploadNotFoundError, type FileFormat, type TablePage } from '@automate/core';
import { readTablePage, type TableReadLimits, type TableView } from '../artifacts/artifact-reader';
import type { UploadRepository } from '../db/repositories/upload-repository';
import type { UploadFileStore } from './upload-file-store';

export interface UploadTableServiceDependencies {
  readonly uploads: Pick<UploadRepository, 'getById'>;
  readonly store: Pick<UploadFileStore, 'absolute'>;
  readonly limits: TableReadLimits;
}

/** Reads pages of attached and staged files. */
export class UploadTableService {
  constructor(private readonly deps: UploadTableServiceDependencies) {}

  /**
   * One page of an uploaded file.
   * @param id Upload id.
   * @param query The page and the view.
   * @param signal Cancels the read when the client leaves.
   * @throws UploadNotFoundError for an unknown id; UploadFileMissingError when the file is gone; the readers' own errors.
   */
  async tablePage(id: number, query: { readonly offset: number; readonly limit: number; readonly view: TableView }, signal: AbortSignal): Promise<TablePage> {
    const row = this.deps.uploads.getById(id);
    if (!row) throw new UploadNotFoundError(id);
    const file = this.deps.store.absolute(row.filePath);
    if (!statSync(file, { throwIfNoEntry: false })) throw new UploadFileMissingError();
    const page = await readTablePage(file, row.format as FileFormat, query.offset, query.limit, this.deps.limits, signal, query.view);
    return { ...page, formulaCellCount: null };
  }
}
