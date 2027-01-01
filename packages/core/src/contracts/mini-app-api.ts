// ---------------------------------------------------------------------------
// Request and response shapes for mini apps (FEAT-125).
//
// No response here holds an app's HTML: a page is only ever sent by a content
// route, with its protective headers. Names and summaries are AI-written and are
// rendered as text. A problem has no field for the error's message.
// ---------------------------------------------------------------------------

import { Type, type Static, type TSchema } from '@sinclair/typebox';
import { EXECUTION_STATUSES } from '../conversation/execution-state';
import { AppProblemSchema } from '../mini-apps/app-messages';
import { MAX_APP_CHANGE_CHARS } from '../mini-apps/limits';
import { CursorSchema, PageLimitSchema } from './history-api';

const Closed = { additionalProperties: false } as const;
const Id = Type.Integer({ minimum: 1 });
const Count = Type.Integer({ minimum: 0 });
const Digest = Type.String({ pattern: '^[0-9a-f]{64}$' });
const Nullable = <T extends TSchema>(schema: T) => Type.Union([schema, Type.Null()]);
const Status = Type.Union(EXECUTION_STATUSES.map((status) => Type.Literal(status)));

/** `GET /api/executions/:id/app`: the file a run made, without its HTML. */
export const AppCandidateSchema = Type.Object({
  name: Type.String(), summary: Type.String(), attempt: Id, byteSize: Count, sha256: Digest,
  openCheck: Type.Union([Type.Literal('pending'), Type.Literal('passed'), Type.Literal('failed')]),
  openProblem: Nullable(AppProblemSchema),
  /** The app this run changes, or null for a new one. */
  app: Nullable(Type.Object({ id: Id, name: Type.String() })),
  /** True when the app got a newer version after this file was made, so it can no longer be kept. */
  outdated: Type.Boolean(),
});

/** `POST /api/executions/:id/app/open-check`. */
export const OpenCheckRequestSchema = Type.Object({
  sha256: Digest, result: Type.Union([Type.Literal('passed'), Type.Literal('failed')]), problem: Type.Optional(AppProblemSchema),
}, Closed);

/** One row of the Apps page. */
export const AppListItemSchema = Type.Object({ id: Id, name: Type.String(), summary: Type.String(), versionNumber: Id, pinned: Type.Boolean() });
export const AppListPageSchema = Type.Object({ items: Type.Array(AppListItemSchema), nextCursor: Nullable(CursorSchema), hasMore: Type.Boolean() });
/** Paging for the app list and an app's versions. */
export const AppPageQuerySchema = Type.Object({ cursor: Type.Optional(CursorSchema), limit: Type.Optional(PageLimitSchema) }, Closed);

/** `GET /api/apps/:id`. */
export const AppDetailSchema = Type.Object({
  id: Id, name: Type.String(), pinned: Type.Boolean(), createdAt: Type.String(), updatedAt: Type.String(),
  version: Type.Object({ number: Id, summary: Type.String(), byteSize: Count, createdAt: Type.String() }),
  /** `revision` is 0 until something was saved; `stored` is false after clearing. */
  data: Type.Object({ stored: Type.Boolean(), byteSize: Count, revision: Count, updatedAt: Nullable(Type.String()) }),
  /** A change that is still being made, or waits for the person. */
  openChange: Nullable(Type.Object({ taskId: Id, executionId: Id, status: Status })),
});

/** `GET /api/apps/pinned`. */
export const PinnedAppsSchema = Type.Object({ items: Type.Array(Type.Object({ id: Id, name: Type.String() })) });
export const PinAppRequestSchema = Type.Object({ pinned: Type.Boolean() }, Closed);

/** `GET /api/apps/:id/data`. `value` is whatever JSON the app saved. */
export const AppDataSchema = Type.Object({ value: Type.Unknown(), revision: Count, updatedAt: Nullable(Type.String()) });
export const SaveAppDataRequestSchema = Type.Object({ value: Type.Unknown(), expectedRevision: Count }, Closed);
export const SaveAppDataResponseSchema = Type.Object({ revision: Count, updatedAt: Nullable(Type.String()) });
export const ClearAppDataRequestSchema = Type.Object({ expectedRevision: Count }, Closed);

/** `POST /api/apps/:id/changes`. */
export const ChangeAppRequestSchema = Type.Object({
  request: Type.String({ maxLength: MAX_APP_CHANGE_CHARS, pattern: '\\S' }), timeZone: Type.Optional(Type.String({ maxLength: 100 })),
}, Closed);
export const ChangeAppResponseSchema = Type.Object({ taskId: Id, executionId: Id });

/** One row of an app's history, newest first. */
export const AppVersionItemSchema = Type.Object({ number: Id, summary: Type.String(), createdAt: Type.String(), restoredFrom: Nullable(Id) });
export const AppVersionPageSchema = Type.Object({ items: Type.Array(AppVersionItemSchema), nextCursor: Nullable(CursorSchema), hasMore: Type.Boolean() });
export const RestoreAppVersionRequestSchema = Type.Object({ versionNumber: Id, expectedCurrent: Id }, Closed);
export const DeleteAppResponseSchema = Type.Object({ appId: Id, versions: Count });

export type AppCandidate = Static<typeof AppCandidateSchema>;
export type OpenCheckRequest = Static<typeof OpenCheckRequestSchema>;
export type AppListItem = Static<typeof AppListItemSchema>;
export type AppListPage = Static<typeof AppListPageSchema>;
export type AppDetail = Static<typeof AppDetailSchema>;
export type PinnedApps = Static<typeof PinnedAppsSchema>;
export type AppData = Static<typeof AppDataSchema>;
export type SaveAppDataRequest = Static<typeof SaveAppDataRequestSchema>;
export type SaveAppDataResponse = Static<typeof SaveAppDataResponseSchema>;
export type ChangeAppRequest = Static<typeof ChangeAppRequestSchema>;
export type ChangeAppResponse = Static<typeof ChangeAppResponseSchema>;
export type AppVersionItem = Static<typeof AppVersionItemSchema>;
export type AppVersionPage = Static<typeof AppVersionPageSchema>;
export type DeleteAppResponse = Static<typeof DeleteAppResponseSchema>;
