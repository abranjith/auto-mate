import type { AppCandidate, AppData, AppDetail, AppListItem, AppVersionItem, SaveAppDataResponse } from '@automate/core';
import type { MiniAppCandidateRow } from '../db/repositories/mini-app-candidate-repository';
import type { MiniAppDataRow, MiniAppRepository, MiniAppRow, MiniAppVersionRow, OpenChange } from '../db/repositories/mini-app-repository';
import { parseProblem } from './app-source';

/** A candidate without its HTML. */
export function presentCandidate(row: MiniAppCandidateRow, app: MiniAppRow | null, outdated: boolean): AppCandidate {
  return {
    name: row.name, summary: row.summary, attempt: row.attempt, byteSize: row.byteSize, sha256: row.sha256,
    openCheck: row.openCheck as AppCandidate['openCheck'], openProblem: parseProblem(row.openProblem),
    app: app ? { id: app.id, name: app.name } : null, outdated,
  };
}

export function presentListItem(row: ReturnType<MiniAppRepository['list']>['items'][number]): AppListItem {
  return { id: row.id, name: row.name, summary: row.summary, versionNumber: row.versionNumber, pinned: row.pinnedAt !== null };
}

export function presentVersion(row: ReturnType<MiniAppRepository['listVersions']>['items'][number]): AppVersionItem {
  return { number: row.versionNumber, summary: row.summary, createdAt: row.createdAt.toISOString(), restoredFrom: row.restoredFrom };
}

/** One app with its current version and the facts about its data, never the data itself. */
export function presentDetail(app: MiniAppRow, version: MiniAppVersionRow, data: MiniAppDataRow | undefined, openChange: OpenChange | undefined): AppDetail {
  return {
    id: app.id, name: app.name, pinned: app.pinnedAt !== null, createdAt: app.createdAt.toISOString(), updatedAt: app.updatedAt.toISOString(),
    version: { number: version.versionNumber, summary: version.summary, byteSize: version.byteSize, createdAt: version.createdAt.toISOString() },
    data: { stored: (data?.value ?? null) !== null, byteSize: data?.byteSize ?? 0, revision: data?.revision ?? 0, updatedAt: data?.updatedAt.toISOString() ?? null },
    openChange: openChange ? { taskId: openChange.taskId, executionId: openChange.executionId, status: openChange.status as NonNullable<AppDetail['openChange']>['status'] } : null,
  };
}

export function presentData(row: MiniAppDataRow | undefined): AppData {
  return { value: row?.value == null ? null : JSON.parse(row.value) as unknown, ...presentSaved(row) };
}

export function presentSaved(row: MiniAppDataRow | undefined): SaveAppDataResponse {
  return { revision: row?.revision ?? 0, updatedAt: row?.updatedAt.toISOString() ?? null };
}
