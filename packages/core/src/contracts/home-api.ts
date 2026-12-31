import { Type, type Static, type TSchema } from '@sinclair/typebox';
import { HOME_SECTION_LIMIT } from '../history/limits';
import { TaskHistoryItemSchema } from './history-api';

const Closed = { additionalProperties: false } as const;
const Id = Type.Integer({ minimum: 1 });
const Count = Type.Integer({ minimum: 0 });
const Nullable = <T extends TSchema>(schema: T) => Type.Union([schema, Type.Null()]);
/** A short preview of a longer list that has its own page. */
const Section = <T extends TSchema>(item: T) => Type.Object({ items: Type.Array(item, { maxItems: HOME_SECTION_LIMIT }), hasMore: Type.Boolean() }, Closed);

/** The newest accepted run of one task. */
export const RecentResultSchema = Type.Object({
  taskId: Id, taskName: Type.String(), executionId: Id, completedAt: Type.String(),
  /** Every run of a saved task has the saved task's name, so its file tells the months apart. */
  firstInputName: Nullable(Type.String()), inputCount: Count,
}, Closed);

/** A saved task to run again. */
export const SavedShortcutSchema = Type.Object({ id: Id, name: Type.String(), lastRunAt: Nullable(Type.String()) }, Closed);

/** Counts over the rows that still exist. Each counts tasks, not runs. */
export const HomeNumbersSchema = Type.Object({
  /** Tasks with at least one accepted run. */
  tasksCompleted: Count,
  /** Those that ran a saved task, also one deleted since. */
  savedTaskReruns: Count,
  /** Files of accepted runs. */
  filesProduced: Count,
  /** By-hand time from the person's own estimates, and how many reruns it covers. Null without an estimate. */
  handTime: Nullable(Type.Object({ minutes: Id, reruns: Id }, Closed)),
}, Closed);

/** Everything the home page shows, read at one moment. */
export const HomeSummarySchema = Type.Object({
  needsYou: Section(TaskHistoryItemSchema),
  runningCount: Count,
  recentResults: Section(RecentResultSchema),
  savedTasks: Section(SavedShortcutSchema),
  numbers: HomeNumbersSchema,
}, Closed);

export type RecentResult = Static<typeof RecentResultSchema>;
export type SavedShortcut = Static<typeof SavedShortcutSchema>;
export type HomeNumbers = Static<typeof HomeNumbersSchema>;
export type HomeSummary = Static<typeof HomeSummarySchema>;
