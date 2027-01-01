import { RunSettingSchema } from '../reuse/task-settings';
import { Type, type Static, type TSchema } from '@sinclair/typebox';
import { EXECUTION_STATUSES } from '../conversation/execution-state';
import { ResultEvidenceSchema } from '../evidence/result-evidence';
import { HISTORY_SEARCH_MAX_CHARS } from '../history/limits';

const Id = Type.Integer({ minimum: 1 });
const Count = Type.Integer({ minimum: 0 });
const Nullable = <T extends TSchema>(schema: T) => Type.Union([schema, Type.Null()]);
const Status = Type.Union(EXECUTION_STATUSES.map((status) => Type.Literal(status)));
const Trigger = Type.Union([Type.Literal('manual'), Type.Literal('rerun'), Type.Literal('feedback')]);
/** An opaque position in a newest-first list. */
export const CursorSchema = Type.String({ pattern: '^[1-9][0-9]*$' });
/** A page size from 1 to 50, as a query string carries it. */
export const PageLimitSchema = Type.String({ pattern: '^(?:[1-9]|[1-4][0-9]|50)$' });
const Reuse = Nullable(Type.Object({ kind: Type.Union([Type.Literal('run'), Type.Literal('replay'), Type.Literal('repair')]), templateId: Nullable(Id), templateName: Type.String(), revisionNumber: Id }));
/** A run's position among its task's runs, oldest first: the number people see ("Run 2"), never the database id. */
const RunNumber = Type.Integer({ minimum: 1 });
const RunRef = Type.Object({ id: Id, runNumber: RunNumber });
const AsOf = Nullable(Type.Object({ at: Type.Integer(), date: Type.String(), timeZone: Type.String(), source: Type.Union([Type.Literal('now'), Type.Literal('chosen'), Type.Literal('copied')]) }));

/** The app a run made (FEAT-125). `id` is null until the person keeps it, and after the app is deleted. */
const RunAppSchema = Nullable(Type.Object({ id: Nullable(Id), name: Type.String(), versionNumber: Nullable(Id) }));

/** Query for the task-level History list. All filtering is server-side. */
export const TaskHistoryQuerySchema = Type.Object({
  cursor: Type.Optional(CursorSchema),
  limit: Type.Optional(PageLimitSchema),
  status: Type.Optional(Type.Union([Type.Literal('all'), Type.Literal('needs_you'), Type.Literal('running'), Type.Literal('done'), Type.Literal('stopped')])),
  q: Type.Optional(Type.String({ maxLength: HISTORY_SEARCH_MAX_CHARS })),
}, { additionalProperties: false });

export const RunTimelineQuerySchema = Type.Object({ cursor: Type.Optional(CursorSchema), limit: Type.Optional(PageLimitSchema) }, { additionalProperties: false });

export const TaskHistoryItemSchema = Type.Object({
  task: Type.Object({ id: Id, name: Type.String(), createdAt: Type.String() }),
  latestRun: Type.Object({
    id: Id, status: Status, trigger: Trigger, createdAt: Type.String(),
    completedAt: Nullable(Type.String()), durationMs: Nullable(Count),
    errorCode: Nullable(Type.String()), statusSince: Nullable(Type.String()), reuse: Reuse,
  }),
  runCount: Count, inputCount: Count, latestOutputCount: Count,
});

export const TaskHistoryPageSchema = Type.Object({
  items: Type.Array(TaskHistoryItemSchema), nextCursor: Nullable(CursorSchema), hasMore: Type.Boolean(),
});

export const RunTimelineItemSchema = Type.Object({
  id: Id, taskId: Id, runNumber: RunNumber, status: Status, trigger: Trigger,
  retryOfExecutionId: Nullable(Id), hasGuidance: Type.Boolean(), hasReviewFeedback: Type.Boolean(),
  reason: Nullable(Type.String({ maxLength: 140 })),
  savedAs: Type.Array(Type.Object({ templateId: Id, name: Type.String(), revisionNumber: Id })),
  createdAt: Type.String(), completedAt: Nullable(Type.String()), durationMs: Nullable(Count),
  errorCode: Nullable(Type.String()), outputCount: Count, reuse: Reuse,
  /** Files the task was given; 0 means its runs only answer in words. */
  inputCount: Count,
  app: Type.Optional(RunAppSchema),
});

export const RunTimelinePageSchema = Type.Object({
  items: Type.Array(RunTimelineItemSchema), nextCursor: Nullable(CursorSchema), hasMore: Type.Boolean(),
});

/** A small provenance summary. Payloads remain on their owning feature routes. */
export const RunRecordSchema = Type.Object({
  execution: Type.Object({
    id: Id, taskId: Id, runNumber: RunNumber, status: Status, trigger: Trigger, retryOfExecutionId: Nullable(Id),
    provider: Nullable(Type.String()), model: Nullable(Type.String()),
    createdAt: Type.String(), startedAt: Nullable(Type.String()), completedAt: Nullable(Type.String()),
    durationMs: Nullable(Count), errorCode: Nullable(Type.String()), errorMessage: Nullable(Type.String()),
  }),
  personWords: Type.Object({ guidance: Nullable(Type.String()), reviewFeedback: Nullable(Type.String()) }),
  chain: Type.Object({ previous: Nullable(RunRef), next: Type.Array(RunRef) }),
  inputs: Type.Array(Type.Object({ id: Id, originalFilename: Type.String(), format: Type.String(), byteSize: Count, sha256: Type.String() })),
  inputsReadByRun: Nullable(Type.Boolean()),
  disclosure: Nullable(Type.Object({ provider: Nullable(Type.String()), model: Nullable(Type.String()), sendCount: Count, grantedAt: Nullable(Type.String()) })),
  // Questions by where their answer came from: the person, an earlier run of this task, or the proposed default.
  questions: Nullable(Type.Object({ total: Count, answered: Count, byPerson: Count, seeded: Count, defaulted: Count, declined: Count, followUps: Count })),
  code: Nullable(Type.Object({ id: Id, attempt: Count, digest: Type.String(), shortDigest: Type.String(), testsPassed: Nullable(Type.Boolean()), attemptCount: Count })),
  checks: Nullable(Type.Object({ status: Type.String(), blockingCount: Count, advisoryCount: Count, summary: Type.String(), runtime: Nullable(Type.String()) })),
  /** `approvedEarlierAt` is set when saved code ran on an approval from then, so it has no checks (FEAT-123). */
  approval: Nullable(Type.Object({ decidedAt: Type.String(), acknowledgedWarnings: Type.Boolean(), approvedEarlierAt: Nullable(Type.String()) })),
  scriptRun: Nullable(Type.Object({ status: Type.String(), exitCode: Nullable(Type.Integer()), durationMs: Nullable(Count), limitBreach: Nullable(Type.String()), outputTruncated: Type.Boolean(), declaredOutputCount: Count, producedOutputCount: Count, artifactCount: Count, unregisteredOutputCount: Count })),
  outputs: Nullable(Type.Object({ count: Count })),
  /** What Auto-Mate counted in the outputs. Null for a run that did not succeed, or from before FEAT-117. */
  evidence: Nullable(ResultEvidenceSchema),
  /** What the script says it did to the data: unchecked, and null when it did not say. */
  scriptAccount: Nullable(Type.Array(Type.String())),
  transcript: Type.Object({ lastSeq: Count }),
  reuse: Nullable(Type.Object({ kind: Type.Union([Type.Literal('run'), Type.Literal('replay'), Type.Literal('repair')]), templateId: Nullable(Id), templateName: Type.String(), revisionNumber: Id, revisionDigestShort: Type.String(), compatibility: Nullable(Type.Object({ status: Type.String(), advisoryCount: Count })), instructions: Nullable(Type.Array(Type.String())) })),
  asOf: AsOf,
  app: Type.Optional(RunAppSchema),
  /** The values the run used. Left out for code without settings. */
  settings: Type.Optional(Type.Array(RunSettingSchema)),
});

export const TaskCountsSchema = Type.Object({
  runs: Count, inputs: Count, outputs: Count, openRunId: Nullable(Id),
  /** FEAT-111: names of saved tasks with a revision saved from this task's runs; they survive its deletion. */
  savedAs: Type.Optional(Type.Array(Type.String())),
  /** FEAT-125: names of apps with a version made by this task; they survive its deletion. */
  apps: Type.Optional(Type.Array(Type.String())),
  /** FEAT-120: every output the person marked, oldest first; they go with the task. */
  favorites: Type.Optional(Type.Array(Type.Object({ id: Id, name: Type.String(), runNumber: RunNumber }))),
});

export const DeleteTaskResponseSchema = Type.Object({
  taskId: Id,
  removed: Type.Object({ runs: Count, inputs: Count, outputs: Count }),
  filesPendingRemoval: Count,
});

export type TaskHistoryQuery = Static<typeof TaskHistoryQuerySchema>;
export type TaskHistoryItem = Static<typeof TaskHistoryItemSchema>;
export type TaskHistoryPage = Static<typeof TaskHistoryPageSchema>;
export type RunTimelineQuery = Static<typeof RunTimelineQuerySchema>;
export type RunTimelineItem = Static<typeof RunTimelineItemSchema>;
export type RunTimelinePage = Static<typeof RunTimelinePageSchema>;
export type RunRecord = Static<typeof RunRecordSchema>;
export type TaskCounts = Static<typeof TaskCountsSchema>;
export type DeleteTaskResponse = Static<typeof DeleteTaskResponseSchema>;
