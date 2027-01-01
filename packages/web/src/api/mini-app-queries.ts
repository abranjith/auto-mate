import { Value } from '@sinclair/typebox/value';
import { useInfiniteQuery, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  AppCandidateSchema, AppDataSchema, AppDetailSchema, AppListPageSchema, AppVersionPageSchema, ChangeAppResponseSchema, DeleteAppResponseSchema, PinnedAppsSchema, SaveAppDataResponseSchema,
  type AppCandidate, type AppData, type AppDetail, type AppListPage, type AppVersionPage, type ChangeAppRequest, type ChangeAppResponse, type DeleteAppResponse, type OpenCheckRequest, type PinnedApps, type SaveAppDataResponse,
} from '@automate/core';
import { getJson, sendJson } from './api-client';

const valid = <T>(schema: Parameters<typeof Value.Check>[0]) => (value: unknown): value is T => Value.Check(schema, value);
const page = (cursor?: string): string => `?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;

/** Where the file a run made is served, for the frame it is tried in. */
export const candidateContentUrl = (executionId: number): string => `/api/executions/${executionId}/app/content`;
/** Where an app's current version is served, for its frame. */
export const appContentUrl = (id: number): string => `/api/apps/${id}/content`;
/** Where what an app saved can be downloaded. */
export const appDataExportUrl = (id: number): string => `/api/apps/${id}/data/export`;

export const getCandidate = (executionId: number) => getJson(`/executions/${executionId}/app`, valid<AppCandidate>(AppCandidateSchema));
export const recordOpenCheck = (executionId: number, request: OpenCheckRequest) => sendJson(`/executions/${executionId}/app/open-check`, 'POST', request, valid<AppCandidate>(AppCandidateSchema));
export const getApps = (cursor?: string) => getJson(`/apps${page(cursor)}`, valid<AppListPage>(AppListPageSchema));
export const getApp = (id: number) => getJson(`/apps/${id}`, valid<AppDetail>(AppDetailSchema));
export const getPinnedApps = () => getJson('/apps/pinned', valid<PinnedApps>(PinnedAppsSchema));
export const pinApp = (id: number, pinned: boolean) => sendJson(`/apps/${id}/pin`, 'PUT', { pinned }, valid<AppDetail>(AppDetailSchema));
export const getAppData = (id: number) => getJson(`/apps/${id}/data`, valid<AppData>(AppDataSchema));
export const saveAppData = (id: number, value: unknown, expectedRevision: number) => sendJson(`/apps/${id}/data`, 'PUT', { value, expectedRevision }, valid<SaveAppDataResponse>(SaveAppDataResponseSchema));
export const clearAppData = (id: number, expectedRevision: number) => sendJson(`/apps/${id}/data`, 'DELETE', { expectedRevision }, valid<SaveAppDataResponse>(SaveAppDataResponseSchema));
export const getAppVersions = (id: number, cursor?: string) => getJson(`/apps/${id}/versions${page(cursor)}`, valid<AppVersionPage>(AppVersionPageSchema));
export const restoreAppVersion = (id: number, versionNumber: number, expectedCurrent: number) => sendJson(`/apps/${id}/restore`, 'POST', { versionNumber, expectedCurrent }, valid<AppDetail>(AppDetailSchema));
export const changeApp = (id: number, request: ChangeAppRequest) => sendJson(`/apps/${id}/changes`, 'POST', request, valid<ChangeAppResponse>(ChangeAppResponseSchema));
export const deleteApp = (id: number) => sendJson(`/apps/${id}`, 'DELETE', undefined, valid<DeleteAppResponse>(DeleteAppResponseSchema));

/** The file a run made. It is read once: only this page changes it. */
export const useCandidate = (executionId: number) => useQuery({ queryKey: ['app-candidate', executionId], queryFn: () => getCandidate(executionId) });
export const useApps = () => useInfiniteQuery({ queryKey: ['apps', 'list'], initialPageParam: undefined as string | undefined, queryFn: ({ pageParam }) => getApps(pageParam), getNextPageParam: (last) => last.nextCursor ?? undefined });
export const useApp = (id: number) => useQuery({ queryKey: ['apps', 'detail', id], queryFn: () => getApp(id) });
export const usePinnedApps = () => useQuery({ queryKey: ['apps', 'pinned'], queryFn: getPinnedApps });
export const useAppVersions = (id: number, enabled: boolean) => useInfiniteQuery({ queryKey: ['apps', 'versions', id], enabled, initialPageParam: undefined as string | undefined, queryFn: ({ pageParam }) => getAppVersions(id, pageParam), getNextPageParam: (last) => last.nextCursor ?? undefined });

/** Read every list and page about apps again. */
export const refreshApps = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: ['apps'] });
/** `refreshApps` for the current page. @example const refresh = useRefreshApps(); await refresh(); */
export function useRefreshApps(): () => Promise<void> {
  const client = useQueryClient();
  return () => refreshApps(client);
}
