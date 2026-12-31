// The results library's contracts (FEAT-120): outputs of every task, newest first.

import { Type, type Static } from '@sinclair/typebox';
import { RESULT_TYPE_GROUP_KEYS } from '../artifacts/results-filter';
import { EXECUTION_STATUSES } from '../conversation/execution-state';
import { HISTORY_SEARCH_MAX_CHARS } from '../history/limits';
import { ArtifactViewSchema } from './artifact-api';
import { CursorSchema, PageLimitSchema } from './history-api';

const Id = Type.Integer({ minimum: 1 });
/** Whole seconds since 1970, as the address carries them. */
const EpochSeconds = Type.String({ pattern: '^[0-9]{1,12}$' });

/** `GET /api/artifacts` query. `from` is the first second included; `before` is the first one left out. */
export const ResultsQuerySchema = Type.Object({
  cursor: Type.Optional(CursorSchema),
  limit: Type.Optional(PageLimitSchema),
  q: Type.Optional(Type.String({ maxLength: HISTORY_SEARCH_MAX_CHARS })),
  type: Type.Optional(Type.Union(RESULT_TYPE_GROUP_KEYS.map((key) => Type.Literal(key)))),
  /** Only what the person marked. Leave it out for everything. */
  favorites: Type.Optional(Type.Literal('true')),
  from: Type.Optional(EpochSeconds),
  before: Type.Optional(EpochSeconds),
}, { additionalProperties: false });

/** One output, with the task and the run it came from. */
export const ResultItemSchema = Type.Object({
  artifact: ArtifactViewSchema,
  task: Type.Object({ id: Id, name: Type.String() }),
  run: Type.Object({
    id: Id,
    /** The run's place among its task's runs, which is the number people see. */
    runNumber: Id,
    status: Type.Union(EXECUTION_STATUSES.map((status) => Type.Literal(status))),
    errorCode: Type.Union([Type.String(), Type.Null()]),
  }),
});

export const ResultsPageSchema = Type.Object({
  items: Type.Array(ResultItemSchema), nextCursor: Type.Union([CursorSchema, Type.Null()]), hasMore: Type.Boolean(),
});

export type ResultsQuery = Static<typeof ResultsQuerySchema>;
export type ResultItem = Static<typeof ResultItemSchema>;
export type ResultsPage = Static<typeof ResultsPageSchema>;
