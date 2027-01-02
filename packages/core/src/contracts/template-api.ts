import { Type, type Static } from '@sinclair/typebox';
import { LibraryNoticeSchema } from '../libraries/library-reports';
import { AsOfSchema } from '../reuse/as-of';
import { CompatibilityReportSchema } from '../reuse/compatibility';
import { InputContractSchema } from '../reuse/input-contract';
import { SavedStartSchema } from '../reuse/saved-start';
import { DeclaredSettingSchema, SettingValuesSchema } from '../reuse/task-settings';
import { RepairMappingSchema } from '../reuse/mapping';
import { MANUAL_MINUTES_MAX, TEMPLATE_DESCRIPTION_MAX_CHARS, TEMPLATE_NAME_MAX_CHARS, TEMPLATE_PAGE_MAX } from '../reuse/limits';
import { CodeFileSchema, DeclaredOutputSchema } from './generation-api';
import { TaskSchema, ExecutionSummarySchema } from './task-api';

const Closed = { additionalProperties: false } as const;
const Id = Type.Integer({ minimum: 1 });
const Digest = Type.String({ pattern: '^[0-9a-f]{64}$' });
const ManualMinutes = Type.Integer({ minimum: 1, maximum: MANUAL_MINUTES_MAX });
const Nullable = <T extends ReturnType<typeof Type.String>>(schema: T) => Type.Union([schema, Type.Null()]);
export const TemplateIdParamsSchema = Type.Object({ id: Id }, Closed);
export const TemplateListQuerySchema = Type.Object({ cursor: Type.Optional(Id), limit: Type.Optional(Type.Integer({ minimum: 1, maximum: TEMPLATE_PAGE_MAX })) }, Closed);
export const TemplateCompatibilityQuerySchema = Type.Object({ uploadIds: Type.Array(Id, { minItems: 1, uniqueItems: true }), asOfDate: Type.Optional(Type.String()), timeZone: Type.Optional(Type.String()) }, Closed);
/** `manualMinutes` is the person's own by-hand time. It belongs to a new saved task, so it cannot come with `templateId`. */
export const SaveExecutionRequestSchema = Type.Object({ name: Type.Optional(Type.String({ maxLength: TEMPLATE_NAME_MAX_CHARS })), templateId: Type.Optional(Id), manualMinutes: Type.Optional(ManualMinutes) }, Closed);
/** Change how a saved task is described. A field left out keeps its value; null clears a description or a by-hand time. */
export const UpdateTemplateRequestSchema = Type.Object({ name: Type.Optional(Type.String({ maxLength: TEMPLATE_NAME_MAX_CHARS, pattern: '\\S' })), description: Type.Optional(Nullable(Type.String({ maxLength: TEMPLATE_DESCRIPTION_MAX_CHARS }))), manualMinutes: Type.Optional(Type.Union([ManualMinutes, Type.Null()])) }, { ...Closed, minProperties: 1 });
/** `currentRevisionNumber` is the newest revision the person was looking at, so a change since then is caught. */
export const RestoreRevisionRequestSchema = Type.Object({ currentRevisionNumber: Id }, Closed);
export const StartTemplateRunRequestSchema = Type.Object({ uploadIds: Type.Array(Id, { minItems: 1, uniqueItems: true }), compatibilityDigest: Digest, asOf: Type.Optional(AsOfSchema), asOfDate: Type.Optional(Type.String()), timeZone: Type.Optional(Type.String()), settings: Type.Optional(SettingValuesSchema) }, Closed);
export const TemplateConsentSchema = Type.Object({ consentId: Id, payloadDigest: Digest }, Closed);
export const StartTemplateRepairRequestSchema = Type.Object({ uploadIds: Type.Array(Id, { minItems: 1, uniqueItems: true }), mapping: RepairMappingSchema, consent: TemplateConsentSchema, asOfDate: Type.Optional(Type.String()), timeZone: Type.Optional(Type.String()) }, Closed);
export const RepairExecutionRequestSchema = Type.Object({ mapping: Type.Optional(RepairMappingSchema), consent: TemplateConsentSchema, note: Type.Optional(Type.String()) }, Closed);
export const TemplateSummarySchema = Type.Object({ id: Id, name: Type.String(), currentRevisionNumber: Id, revisionCount: Type.Integer({ minimum: 1 }), runCount: Type.Integer({ minimum: 0 }), lastRunAt: Nullable(Type.String()), createdAt: Type.String() }, Closed);
/** `description` is the person's own wording when they wrote one; `request` is always what they first asked. */
export const TemplateSchema = Type.Object({ id: Id, name: Type.String(), description: Type.String(), request: Type.String(), manualMinutes: Type.Union([ManualMinutes, Type.Null()]), createdAt: Type.String(), updatedAt: Type.String() }, Closed);
export const TemplateRevisionSummarySchema = Type.Object({ id: Id, number: Id, createdAt: Type.String(), sourceExecutionId: Type.Union([Id, Type.Null()]), restoredFromRevisionNumber: Type.Union([Id, Type.Null()]), note: Nullable(Type.String()) }, Closed);
export const TemplateRevisionSchema = Type.Object({ id: Id, number: Id, createdAt: Type.String(), contentDigestShort: Type.String(), summary: Type.String(), declaredOutputs: Type.Array(DeclaredOutputSchema), settings: Type.Array(DeclaredSettingSchema), inputs: InputContractSchema.properties.inputs, rules: InputContractSchema.properties.rules, notes: InputContractSchema.properties.notes, runtimeLine: Type.String(), readsWallClock: Type.Array(Type.Object({ path: Type.String(), line: Id }, Closed)), note: Nullable(Type.String()) }, Closed);
export const TemplateListResponseSchema = Type.Object({ items: Type.Array(TemplateSummarySchema), nextCursor: Type.Union([Id, Type.Null()]), hasMore: Type.Boolean() }, Closed);
export const TemplateDetailResponseSchema = Type.Object({ template: TemplateSchema, currentRevision: TemplateRevisionSchema, revisions: Type.Array(TemplateRevisionSummarySchema), /** What was reported about the current revision's added libraries since. Null when there is nothing to say. */ libraries: Type.Union([LibraryNoticeSchema, Type.Null()]) }, Closed);
export const TemplateRevisionDetailResponseSchema = Type.Object({ revision: TemplateRevisionSchema, files: Type.Array(CodeFileSchema) }, Closed);
export const SavePreviewResponseSchema = Type.Object({ saveable: Type.Boolean(), reason: Nullable(Type.String()), alreadySaved: Type.Union([Type.Object({ templateId: Id, name: Type.String(), revisionNumber: Id }, Closed), Type.Null()]), defaultName: Type.String(), promoteTarget: Type.Union([Type.Object({ templateId: Id, name: Type.String(), nextRevisionNumber: Id }, Closed), Type.Null()]), keeps: Type.Object({ inputs: Type.Array(Type.Object({ label: Type.String(), format: Type.String(), sheets: Type.Array(Type.String()), requiredColumns: Type.Array(Type.String()) }, Closed)), ruleCount: Type.Integer(), noteCount: Type.Integer(), settings: Type.Array(DeclaredSettingSchema) }, Closed), lostSettings: Type.Array(Type.String()), readsWallClock: Type.Array(Type.Object({ path: Type.String(), line: Id }, Closed)) }, Closed);
export const SaveExecutionResponseSchema = Type.Object({ template: TemplateSchema, revision: TemplateRevisionSummarySchema }, Closed);
export const CompatibilityResponseSchema = Type.Object({ report: CompatibilityReportSchema, digest: Digest, asOf: AsOfSchema, /** What Start will do. Null for a run that is being repaired. */ start: Type.Union([SavedStartSchema, Type.Null()]) }, Closed);
export const StartTemplateRunResponseSchema = Type.Object({ task: TaskSchema, execution: ExecutionSummarySchema }, Closed);
export const ReplayResponseSchema = Type.Object({ execution: ExecutionSummarySchema }, Closed);
export const DeleteTemplateResponseSchema = Type.Object({ templateId: Id, removed: Type.Object({ revisions: Type.Integer({ minimum: 0 }) }, Closed), runsKept: Type.Integer({ minimum: 0 }) }, Closed);

export type TemplateCompatibilityQuery = Static<typeof TemplateCompatibilityQuerySchema>;
export type SaveExecutionRequest = Static<typeof SaveExecutionRequestSchema>;
export type UpdateTemplateRequest = Static<typeof UpdateTemplateRequestSchema>;
export type RestoreRevisionRequest = Static<typeof RestoreRevisionRequestSchema>;
export type StartTemplateRunRequest = Static<typeof StartTemplateRunRequestSchema>;
export type StartTemplateRepairRequest = Static<typeof StartTemplateRepairRequestSchema>;
export type RepairExecutionRequest = Static<typeof RepairExecutionRequestSchema>;
export type TemplateListResponse = Static<typeof TemplateListResponseSchema>;
export type TemplateDetailResponse = Static<typeof TemplateDetailResponseSchema>;
export type TemplateRevisionDetailResponse = Static<typeof TemplateRevisionDetailResponseSchema>;
export type SavePreviewResponse = Static<typeof SavePreviewResponseSchema>;
export type CompatibilityResponse = Static<typeof CompatibilityResponseSchema>;
export type SaveExecutionResponse = Static<typeof SaveExecutionResponseSchema>;
export type StartTemplateRunResponse = Static<typeof StartTemplateRunResponseSchema>;
export type ReplayResponse = Static<typeof ReplayResponseSchema>;
export type DeleteTemplateResponse = Static<typeof DeleteTemplateResponseSchema>;
