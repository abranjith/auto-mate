// ---------------------------------------------------------------------------
// What Auto-Mate measured about a run's outputs (FEAT-117 TASK-006): counts and
// headings, never rows. These are facts to judge a result by, not a verdict.
//
// Column names and counts describe the person's data: they stay in the local
// database, and are never logged or put in a prompt.
// ---------------------------------------------------------------------------

import { Type, type Static } from '@sinclair/typebox';
import { MAX_EVIDENCE_COLUMN_NAMES } from './limits';

const Closed = { additionalProperties: false } as const;
const Count = Type.Integer({ minimum: 0 });
const Nullable = <T extends import('@sinclair/typebox').TSchema>(schema: T) => Type.Union([schema, Type.Null()]);

/** Whether everything, part, or nothing could be measured. */
export const EVIDENCE_STATUSES = ['measured', 'partial', 'unavailable'] as const;
/** Whether everything, part, or nothing could be measured. */
export type EvidenceStatus = (typeof EVIDENCE_STATUSES)[number];
/** Why a measurement is not complete. */
export const EVIDENCE_REASONS = ['time_limit', 'row_limit', 'unreadable_file', 'stopped', 'internal'] as const;
/** Why a measurement is not complete. */
export type EvidenceReason = (typeof EVIDENCE_REASONS)[number];

/** One table the run was given. */
export const EvidenceInputSchema = Type.Object({ label: Type.String(), sheetName: Nullable(Type.String()), isHidden: Type.Boolean(), rowCount: Count, rowCountExact: Type.Boolean(), columnCount: Count }, Closed);
/** One table the run was given. */
export type EvidenceInput = Static<typeof EvidenceInputSchema>;

/** Columns on one side of a comparison: the full count, and the first names. */
export const ColumnChangeSchema = Type.Object({ count: Count, names: Type.Array(Type.String(), { maxItems: MAX_EVIDENCE_COLUMN_NAMES }) }, Closed);
/** Columns on one side of a comparison: the full count, and the first names. */
export type ColumnChange = Static<typeof ColumnChangeSchema>;

/** One table the run made, compared with what it was given. */
export const EvidenceTableSchema = Type.Object({
  sheetName: Nullable(Type.String()),
  rowCount: Count,
  /** False when counting stopped early; `rowCount` is then a minimum. */
  rowCountExact: Type.Boolean(),
  columnCount: Count,
  /** `matched`: the first row was recognized by its input column names. */
  headings: Type.Union([Type.Literal('detected'), Type.Literal('matched'), Type.Literal('unknown')]),
  /** Null when columns could not be compared. `removed` is null unless there was exactly one input table. */
  columns: Nullable(Type.Object({ added: ColumnChangeSchema, removed: Nullable(ColumnChangeSchema) }, Closed)),
}, Closed);
/** One table the run made, compared with what it was given. */
export type EvidenceTable = Static<typeof EvidenceTableSchema>;

/** One file the run made. */
export const EvidenceOutputSchema = Type.Object({
  artifactId: Type.Integer({ minimum: 1 }),
  filename: Type.String(),
  state: Type.Union([Type.Literal('measured'), Type.Literal('not_a_table'), Type.Literal('unreadable'), Type.Literal('not_reached')]),
  tables: Type.Array(EvidenceTableSchema),
}, Closed);
/** One file the run made. */
export type EvidenceOutput = Static<typeof EvidenceOutputSchema>;

/** Everything measured about one run. */
export const ResultEvidenceFactsSchema = Type.Object({ version: Type.Literal(1), inputs: Type.Array(EvidenceInputSchema), outputs: Type.Array(EvidenceOutputSchema) }, Closed);
/** Everything measured about one run. */
export type ResultEvidenceFacts = Static<typeof ResultEvidenceFactsSchema>;

/** A measurement as the run record returns it. */
export const ResultEvidenceSchema = Type.Object({
  status: Type.Union(EVIDENCE_STATUSES.map((status) => Type.Literal(status))),
  reason: Nullable(Type.Union(EVIDENCE_REASONS.map((reason) => Type.Literal(reason)))),
  facts: ResultEvidenceFactsSchema,
}, Closed);
/** A measurement as the run record returns it. */
export interface ResultEvidence { readonly status: EvidenceStatus; readonly reason: EvidenceReason | null; readonly facts: ResultEvidenceFacts }

/** Facts for a run about which nothing could be measured. */
export const NO_EVIDENCE_FACTS: ResultEvidenceFacts = { version: 1, inputs: [], outputs: [] };
