import { sql } from 'drizzle-orm';
import { INTERRUPTED_ON_RESTART, PARKED_STATUSES } from '@automate/core';
import { statusLiterals } from './status-sql';
import {
  check,
  index,
  type AnySQLiteColumn,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

/** Application-level metadata; domain tables are owned by later features. */
export const appMeta = sqliteTable('app_meta', {
  key: text('key').primaryKey().notNull(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' })
    .notNull()
    .default(sql`(unixepoch())`),
});

/** A user's durable plain-language task definition. */
export const task = sqliteTable(
  'task',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    description: text('description').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
    updatedAt: integer('updated_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [
    check(
      'task_description_not_blank',
      sql`length(trim(${table.description})) > 0`,
    ),
  ],
);

/** One stateful run of a task. */
export const execution = sqliteTable(
  'execution',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    taskId: integer('task_id')
      .notNull()
      .references(() => task.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('pending'),
    trigger: text('trigger').notNull().default('manual'),
    agentSessionId: text('agent_session_id'),
    agentLogPath: text('agent_log_path'),
    provider: text('provider'),
    model: text('model'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    usageTurns: integer('usage_turns'),
    usageInputTokens: integer('usage_input_tokens'),
    usageOutputTokens: integer('usage_output_tokens'),
    usageCostUsd: real('usage_cost_usd'),
    startedAt: integer('started_at', { mode: 'timestamp' }),
    completedAt: integer('completed_at', { mode: 'timestamp' }),
    durationMs: integer('duration_ms'),
    /** The run this one was started from by a guidance retry (FEAT-106). SET NULL: deleting a failed run never deletes its replacement. */
    retryOfExecutionId: integer('retry_of_execution_id').references((): AnySQLiteColumn => execution.id, { onDelete: 'set null' }),
    /** The person's free-text hint that seeded this run. User input: it reaches the provider only as the user_prompt source. */
    guidance: text('guidance'),
    /** JSON object of setting name to value, for a run of saved code (FEAT-121). Written once; may hold the person's data. */
    settingValues: text('setting_values'),
    /** The person's words on what was wrong with a reviewed result (FEAT-107). User input: it reaches the provider only as the user_prompt source of the feedback retry. */
    reviewFeedback: text('review_feedback'),
    /** When a person accepted or rejected the result (FEAT-107). */
    reviewedAt: integer('reviewed_at', { mode: 'timestamp' }),
    /** Null only for executions created before FEAT-111. */
    asOfAt: integer('as_of_at', { mode: 'timestamp' }),
    asOfDate: text('as_of_date'),
    asOfTimezone: text('as_of_timezone'),
    asOfSource: text('as_of_source'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [
    check(
      'execution_status_check',
      sql`${table.status} in ('pending','generating','verifying','awaiting_approval','executing','awaiting_review','waiting','completed','failed','aborted','rejected')`,
    ),
    check(
      'execution_trigger_check',
      sql`${table.trigger} in ('manual','rerun','feedback')`,
    ),
    index('execution_task_id').on(table.taskId),
    index('execution_active')
      .on(table.status)
      .where(
        sql`${table.status} in (${sql.raw(statusLiterals(INTERRUPTED_ON_RESTART))})`,
      ),
    // Slot-free and restart-safe answer different questions: waiting is parked but interrupted.
    index('execution_parked').on(table.status).where(sql`${table.status} in (${sql.raw(statusLiterals(PARKED_STATUSES))})`),
    index('execution_retry_of').on(table.retryOfExecutionId).where(sql`${table.retryOfExecutionId} is not null`),
  ],
);

/** Saved task metadata; code and its input contract live in immutable revisions. */
export const taskTemplate = sqliteTable('task_template', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  description: text('description').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  /** The person's own by-hand time (FEAT-119); NULL when skipped. No CHECK: adding one rebuilds this parent table, so the request schema and the repository enforce the range. */
  manualMinutes: integer('manual_minutes'),
  /** The person's own wording (FEAT-121). NULL shows `description`, which stays the original request and is what an AI repair is asked. */
  editedDescription: text('edited_description'),
}, (table) => [
  check('task_template_name_check', sql`length(trim(${table.name})) between 1 and 120`),
  check('task_template_description_check', sql`length(trim(${table.description})) > 0`),
]);

/** One accepted, append-only revision. Deleting its source execution only clears provenance. */
export const templateRevision = sqliteTable('template_revision', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  templateId: integer('template_id').notNull().references(() => taskTemplate.id, { onDelete: 'cascade' }),
  revisionNumber: integer('revision_number').notNull(),
  sourceExecutionId: integer('source_execution_id').references(() => execution.id, { onDelete: 'set null' }),
  contentDigest: text('content_digest').notNull(),
  entrypoint: text('entrypoint').notNull(),
  summary: text('summary').notNull(),
  declaredInputs: text('declared_inputs').notNull(),
  declaredOutputs: text('declared_outputs').notNull(),
  inputContract: text('input_contract').notNull(),
  contractDigest: text('contract_digest').notNull(),
  runtimeFingerprint: text('runtime_fingerprint').notNull(),
  runtimeDetail: text('runtime_detail').notNull(),
  readsWallClock: integer('reads_wall_clock', { mode: 'boolean' }).notNull(),
  note: text('note'),
  /** Copied from the saved run's version, with the same meaning of NULL and `[]`. */
  assumptions: text('assumptions'),
  /** JSON list of the settings this revision accepts (FEAT-121). NULL means none. */
  declaredSettings: text('declared_settings'),
  /** Copied from the saved run's version (FEAT-123): untrusted text. */
  accessReasons: text('access_reasons'),
  /** The added libraries this revision runs with (FEAT-123). NULL means the included ones. */
  librarySetId: integer('library_set_id').references(() => librarySet.id, { onDelete: 'restrict' }),
  /** Set only on a copy of an earlier revision, which has no source run of its own (FEAT-121). */
  restoredFromRevisionNumber: integer('restored_from_revision_number'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
}, (table) => [
  check('template_revision_number_check', sql`${table.revisionNumber} >= 1`),
  check('template_revision_digest_check', sql`length(${table.contentDigest}) = 64`),
  uniqueIndex('template_revision_number').on(table.templateId, table.revisionNumber),
  uniqueIndex('template_revision_source').on(table.sourceExecutionId).where(sql`${table.sourceExecutionId} is not null`),
]);

/**
 * What a person approved for one saved revision on one runtime (FEAT-123). It
 * lets the same code run again on Start, without new checks. Anything that
 * differs, including the version of the rules, needs the checks again.
 */
export const templateApproval = sqliteTable('template_approval', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  revisionId: integer('revision_id').notNull().references(() => templateRevision.id, { onDelete: 'cascade' }),
  contentDigest: text('content_digest').notNull(),
  runtimeFingerprint: text('runtime_fingerprint').notNull(),
  rulesVersion: integer('rules_version').notNull(),
  /** JSON of what was shown. May name a person's folders: never logged. */
  access: text('access').notNull(),
  approvedAt: integer('approved_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
}, (table) => [
  uniqueIndex('template_approval_scope').on(table.revisionId, table.runtimeFingerprint, table.rulesVersion),
]);

/** A revision owns copies of its files, independent of the source task. */
export const templateRevisionFile = sqliteTable('template_revision_file', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  revisionId: integer('revision_id').notNull().references(() => templateRevision.id, { onDelete: 'cascade' }),
  path: text('path').notNull(),
  role: text('role').notNull(),
  content: text('content').notNull(),
  byteSize: integer('byte_size').notNull(),
  sha256: text('sha256').notNull(),
}, (table) => [
  check('template_revision_file_role_check', sql`${table.role} in ('script','test','support')`),
  check('template_revision_file_size_check', sql`${table.byteSize} >= 0`),
  uniqueIndex('template_revision_file_path').on(table.revisionId, table.path),
]);

/** A run's saved-task origin; snapshots survive deleting the saved task. */
export const executionReuse = sqliteTable('execution_reuse', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  executionId: integer('execution_id').notNull().references(() => execution.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  templateId: integer('template_id').references(() => taskTemplate.id, { onDelete: 'set null' }),
  templateRevisionId: integer('template_revision_id').references(() => templateRevision.id, { onDelete: 'set null' }),
  templateName: text('template_name').notNull(),
  revisionNumber: integer('revision_number').notNull(),
  revisionDigest: text('revision_digest').notNull(),
  compatibilityReport: text('compatibility_report'),
  compatibilityDigest: text('compatibility_digest'),
  mapping: text('mapping'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
}, (table) => [
  check('execution_reuse_kind_check', sql`${table.kind} in ('run','replay','repair')`),
  check('execution_reuse_mapping_check', sql`${table.kind} = 'repair' or ${table.mapping} is null`),
  check('execution_reuse_report_check', sql`(${table.compatibilityReport} is null) = (${table.compatibilityDigest} is null)`),
  uniqueIndex('execution_reuse_execution').on(table.executionId),
  index('execution_reuse_template').on(table.templateId).where(sql`${table.templateId} is not null`),
]);

/** Which new upload is presented to saved code under its original input name. */
export const executionInputBinding = sqliteTable('execution_input_binding', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  executionId: integer('execution_id').notNull().references(() => execution.id, { onDelete: 'cascade' }),
  uploadId: integer('upload_id').notNull().references(() => upload.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
  inputName: text('input_name').notNull(),
}, (table) => [
  check('execution_input_binding_position_check', sql`${table.position} >= 0`),
  uniqueIndex('execution_input_binding_name').on(table.executionId, table.inputName),
  uniqueIndex('execution_input_binding_upload').on(table.executionId, table.uploadId),
  uniqueIndex('execution_input_binding_position').on(table.executionId, table.position),
]);

/**
 * Every kind a transcript row may carry (FEAT-109). Replaces the CHECK that
 * FEAT-105 through FEAT-108 each rebuilt `conversation_event` to widen: a new
 * kind is now an INSERT, never a table rebuild. `owner` says whether the kind
 * is one of FEAT-102's five `AgentEvent` members (`agent`) or application-owned
 * (`app`); `added_in` is the feature that introduced it. Seeded by migration
 * 0007 from `CONVERSATION_EVENT_KINDS`.
 */
export const conversationEventKind = sqliteTable(
  'conversation_event_kind',
  {
    kind: text('kind').primaryKey().notNull(),
    owner: text('owner').notNull(),
    addedIn: text('added_in').notNull(),
  },
  (table) => [check('conversation_event_kind_owner_check', sql`${table.owner} in ('agent','app')`)],
);

/** Append-only transcript row, ordered independently for every execution. */
export const conversationEvent = sqliteTable(
  'conversation_event',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    executionId: integer('execution_id')
      .notNull()
      .references(() => execution.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    /** FK with NO delete action: a kind is never deleted, and removing one that events use must fail loudly. */
    kind: text('kind').notNull().references(() => conversationEventKind.kind),
    payload: text('payload').notNull(),
    at: text('at').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [
    uniqueIndex('conversation_event_execution_seq').on(
      table.executionId,
      table.seq,
    ),
  ],
);

/**
 * One uploaded input file (FEAT-104). Created when its bytes land in
 * `uploads/staged/`; `task_id` is set when a task claims it. The original
 * bytes are kept for the life of the task (D12). `original_filename` is a
 * display label only and never builds a path.
 */
export const upload = sqliteTable(
  'upload',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    taskId: integer('task_id').references(() => task.id, { onDelete: 'cascade' }),
    originalFilename: text('original_filename').notNull(),
    storedFilename: text('stored_filename').notNull(),
    filePath: text('file_path').notNull(),
    format: text('format').notNull(),
    mimeType: text('mime_type').notNull(),
    byteSize: integer('byte_size').notNull(),
    sha256: text('sha256').notNull(),
    encoding: text('encoding'),
    profileStatus: text('profile_status').notNull().default('pending'),
    profileErrorCode: text('profile_error_code'),
    profileErrorMessage: text('profile_error_message'),
    profileDurationMs: integer('profile_duration_ms'),
    stagedAt: integer('staged_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
    attachedAt: integer('attached_at', { mode: 'timestamp' }),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [
    check('upload_format_check', sql`${table.format} in ('csv','xlsx')`),
    check(
      'upload_profile_status_check',
      sql`${table.profileStatus} in ('pending','profiling','profiled','failed')`,
    ),
    check('upload_byte_size_check', sql`${table.byteSize} >= 0`),
    index('upload_task_id').on(table.taskId),
    index('upload_staged')
      .on(table.stagedAt)
      .where(sql`${table.taskId} is null`),
  ],
);

/** One profiled table: the whole of a CSV, or one worksheet of a workbook. */
export const uploadProfile = sqliteTable(
  'upload_profile',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    uploadId: integer('upload_id')
      .notNull()
      .references(() => upload.id, { onDelete: 'cascade' }),
    sheetName: text('sheet_name'),
    sheetIndex: integer('sheet_index').notNull().default(0),
    isHidden: integer('is_hidden', { mode: 'boolean' }).notNull().default(false),
    rowCount: integer('row_count').notNull(),
    rowCountExact: integer('row_count_exact', { mode: 'boolean' })
      .notNull()
      .default(true),
    columnCount: integer('column_count').notNull(),
    hasHeader: integer('has_header', { mode: 'boolean' }).notNull(),
    headerRowIndex: integer('header_row_index'),
    delimiter: text('delimiter'),
    dialect: text('dialect'),
    raggedRowCount: integer('ragged_row_count').notNull().default(0),
    blankRowCount: integer('blank_row_count').notNull().default(0),
    mergedCellCount: integer('merged_cell_count').notNull().default(0),
    formulaCellCount: integer('formula_cell_count').notNull().default(0),
    sampleRows: text('sample_rows').notNull(),
    notes: text('notes').notNull().default('[]'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [
    check('upload_profile_row_count_check', sql`${table.rowCount} >= 0`),
    uniqueIndex('upload_profile_sheet').on(table.uploadId, table.sheetIndex),
  ],
);

/** One column of one profiled table, promoted to rows so inputs can be compared by query. */
export const uploadColumn = sqliteTable(
  'upload_column',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profileId: integer('profile_id')
      .notNull()
      .references(() => uploadProfile.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    name: text('name').notNull(),
    originalName: text('original_name'),
    inferredType: text('inferred_type').notNull(),
    typeConfidence: real('type_confidence').notNull(),
    isMixedType: integer('is_mixed_type', { mode: 'boolean' })
      .notNull()
      .default(false),
    nullCount: integer('null_count').notNull().default(0),
    blankCount: integer('blank_count').notNull().default(0),
    valueCount: integer('value_count').notNull().default(0),
    distinctCount: integer('distinct_count'),
    isHighCardinality: integer('is_high_cardinality', { mode: 'boolean' })
      .notNull()
      .default(false),
    stats: text('stats'),
    topValues: text('top_values'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [
    check(
      'upload_column_inferred_type_check',
      sql`${table.inferredType} in ('integer','decimal','boolean','date','datetime','string','empty')`,
    ),
    check(
      'upload_column_type_confidence_check',
      sql`${table.typeConfidence} between 0.0 and 1.0`,
    ),
    // D04 as a data constraint: a high-cardinality column holds no values to disclose.
    check(
      'upload_column_high_cardinality_check',
      sql`${table.isHighCardinality} = 0 or (${table.distinctCount} is null and ${table.topValues} is null)`,
    ),
    uniqueIndex('upload_column_position').on(table.profileId, table.position),
    index('upload_column_name').on(table.name),
  ],
);

/** One immutable approval of exact disclosure bytes and recipient. */
export const disclosureConsent = sqliteTable(
  'disclosure_consent',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    taskId: integer('task_id').references(() => task.id, { onDelete: 'cascade' }),
    uploadIds: text('upload_ids').notNull(),
    payloadDigest: text('payload_digest').notNull(),
    payloadSnapshot: text('payload_snapshot').notNull(),
    byteSize: integer('byte_size').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    scopeContext: integer('scope_context', { mode: 'boolean' }).notNull().default(true),
    scopeDiagnostics: integer('scope_diagnostics', { mode: 'boolean' }).notNull().default(false),
    grantedAt: integer('granted_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
    revokedAt: integer('revoked_at', { mode: 'timestamp' }),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (table) => [
    check('disclosure_consent_byte_size_check', sql`${table.byteSize} >= 0`),
    index('disclosure_consent_task').on(table.taskId),
    uniqueIndex('disclosure_consent_digest').on(table.taskId, table.payloadDigest, table.provider, table.model).where(sql`${table.revokedAt} is null`),
  ],
);

/** Append-only proof of bytes authorized for a provider transmission. */
export const disclosureTransmission = sqliteTable(
  'disclosure_transmission',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    executionId: integer('execution_id').notNull().references(() => execution.id, { onDelete: 'cascade' }),
    consentId: integer('consent_id').notNull().references(() => disclosureConsent.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    payloadDigest: text('payload_digest').notNull(),
    payloadSnapshot: text('payload_snapshot'),
    byteSize: integer('byte_size').notNull(),
    summary: text('summary').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    at: integer('at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (table) => [
    check('disclosure_transmission_kind_check', sql`${table.kind} in ('context','diagnostics')`),
    check('disclosure_transmission_byte_size_check', sql`${table.byteSize} >= 0`),
    check('disclosure_transmission_snapshot_check', sql`(${table.kind} = 'context' and ${table.payloadSnapshot} is null) or (${table.kind} = 'diagnostics' and ${table.payloadSnapshot} is not null)`),
    index('disclosure_transmission_execution').on(table.executionId),
  ],
);

/** One pre-flight or agent-originated question batch. */
export const clarification = sqliteTable(
  'clarification',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    executionId: integer('execution_id').notNull().references(() => execution.id, { onDelete: 'cascade' }),
    source: text('source').notNull(),
    callId: text('call_id'),
    status: text('status').notNull().default('pending'),
    declineReason: text('decline_reason'),
    askedAt: integer('asked_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
    settledAt: integer('settled_at', { mode: 'timestamp' }),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (table) => [
    check('clarification_source_check', sql`${table.source} in ('preflight','agent')`),
    check('clarification_status_check', sql`${table.status} in ('pending','answered','declined','cancelled','interrupted')`),
    check('clarification_decline_reason_check', sql`${table.declineReason} is null or ${table.declineReason} in ('question_limit','waiting_capacity')`),
    index('clarification_execution').on(table.executionId),
    uniqueIndex('clarification_call').on(table.callId).where(sql`${table.callId} is not null`),
  ],
);

/** One normalized clarification question and its durable answer. */
export const clarificationQuestion = sqliteTable(
  'clarification_question',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    clarificationId: integer('clarification_id').notNull().references(() => clarification.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    findingKey: text('finding_key'),
    impact: text('impact').notNull(),
    promptText: text('prompt_text').notNull(),
    rationale: text('rationale').notNull(),
    options: text('options'),
    proposedDefault: text('proposed_default').notNull(),
    answer: text('answer'),
    answerSource: text('answer_source'),
    followUpOfQuestionId: integer('follow_up_of_question_id').references((): AnySQLiteColumn => clarificationQuestion.id, { onDelete: 'cascade' }),
    answeredAt: integer('answered_at', { mode: 'timestamp' }),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (table) => [
    check('clarification_question_impact_check', sql`${table.impact} in ('data_loss','meaning')`),
    check('clarification_question_answer_source_check', sql`${table.answerSource} is null or ${table.answerSource} in ('user','default','seeded')`),
    uniqueIndex('clarification_question_position').on(table.clarificationId, table.position),
    index('clarification_question_finding').on(table.findingKey).where(sql`${table.findingKey} is not null`),
    uniqueIndex('clarification_question_follow_up').on(table.followUpOfQuestionId).where(sql`${table.followUpOfQuestionId} is not null`),
  ],
);

/**
 * One candidate script, sealed and immutable (FEAT-106). `content_digest` is
 * the identity FEAT-107 binds verification to and FEAT-108 executes; a draft
 * has none, and every sealed status forbids any change to its files.
 */
export const codeVersion = sqliteTable(
  'code_version',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    executionId: integer('execution_id').notNull().references(() => execution.id, { onDelete: 'cascade' }),
    attempt: integer('attempt').notNull(),
    status: text('status').notNull().default('draft'),
    contentDigest: text('content_digest'),
    /** Relative to the data root: `scripts/{executionId}/attempt-{n}`. */
    dirPath: text('dir_path').notNull(),
    entrypoint: text('entrypoint').notNull().default('main.py'),
    isFinal: integer('is_final', { mode: 'boolean' }).notNull().default(false),
    /** Recorded, never enforced: a final version whose tests failed is a legal state that FEAT-107 judges. */
    testsPassed: integer('tests_passed', { mode: 'boolean' }),
    declaredInputs: text('declared_inputs'),
    declaredOutputs: text('declared_outputs'),
    /** The agent's own description. Model output, therefore untrusted input to the DOM. */
    summary: text('summary'),
    /** JSON list of what the AI said it assumed: untrusted text. NULL means it was not asked; `[]` means it stated none. */
    assumptions: text('assumptions'),
    /** JSON list of the settings this code reads (FEAT-121). NULL means none. */
    declaredSettings: text('declared_settings'),
    /** JSON list of the websites, folders, and programs the rules read from the code (FEAT-123). May name a person's folders: never logged. NULL means not recorded. */
    access: text('access'),
    /** The version of the rules that read it. Set only when nothing had to be rewritten, so a matching version means the code passed. */
    accessRulesVersion: integer('access_rules_version'),
    /** JSON list of why the code needs each one, in the AI's words: untrusted text. */
    accessReasons: text('access_reasons'),
    /** The added libraries this version runs with (FEAT-123). NULL means the included ones. */
    librarySetId: integer('library_set_id').references(() => librarySet.id, { onDelete: 'restrict' }),
    sealedAt: integer('sealed_at', { mode: 'timestamp' }),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (table) => [
    check('code_version_status_check', sql`${table.status} in ('draft','sealed','tested_pass','tested_fail','superseded')`),
    check('code_version_attempt_check', sql`${table.attempt} >= 1`),
    // Sealed-ness is one fact, not two fields that can disagree.
    check('code_version_sealed_check', sql`(${table.status} = 'draft' and ${table.contentDigest} is null and ${table.sealedAt} is null) or (${table.status} != 'draft' and ${table.contentDigest} is not null and ${table.sealedAt} is not null)`),
    uniqueIndex('code_version_attempt').on(table.executionId, table.attempt),
    uniqueIndex('code_version_final').on(table.executionId).where(sql`${table.isFinal} = 1`),
    uniqueIndex('code_version_draft').on(table.executionId).where(sql`${table.status} = 'draft'`),
    index('code_version_digest').on(table.contentDigest),
  ],
);

/** One file of one version: the authoritative copy. The file on disk is a projection written by the application. */
export const codeFile = sqliteTable(
  'code_file',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    codeVersionId: integer('code_version_id').notNull().references(() => codeVersion.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    role: text('role').notNull(),
    content: text('content').notNull(),
    byteSize: integer('byte_size').notNull(),
    sha256: text('sha256').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (table) => [
    check('code_file_role_check', sql`${table.role} in ('script','test','support')`),
    check('code_file_byte_size_check', sql`${table.byteSize} >= 0`),
    uniqueIndex('code_file_path').on(table.codeVersionId, table.path),
  ],
);

/**
 * One `run_tests` invocation and its outcome (FEAT-106). This table IS the
 * attempt limit: the cap is a COUNT over it, read from the database, so a
 * restart cannot hand the model a fresh budget.
 */
export const generationAttempt = sqliteTable(
  'generation_attempt',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    executionId: integer('execution_id').notNull().references(() => execution.id, { onDelete: 'cascade' }),
    codeVersionId: integer('code_version_id').references(() => codeVersion.id, { onDelete: 'cascade' }),
    attempt: integer('attempt').notNull(),
    callId: text('call_id'),
    status: text('status').notNull().default('running'),
    refusalReason: text('refusal_reason'),
    testsTotal: integer('tests_total'),
    testsPassed: integer('tests_passed'),
    testsFailed: integer('tests_failed'),
    exitCode: integer('exit_code'),
    manifestPresent: integer('manifest_present', { mode: 'boolean' }),
    /** SHA-256 of the FILTERED text handed back to the agent; the text itself lives once, in its transmission receipt. */
    diagnosticDigest: text('diagnostic_digest'),
    droppedLineCount: integer('dropped_line_count'),
    durationMs: integer('duration_ms'),
    startedAt: integer('started_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
    settledAt: integer('settled_at', { mode: 'timestamp' }),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (table) => [
    check('generation_attempt_status_check', sql`${table.status} in ('running','passed','failed','errored','timed_out','aborted','refused','blocked')`),
    check('generation_attempt_refusal_check', sql`${table.refusalReason} is null or ${table.refusalReason} in ('attempt_limit','time_limit','cost_limit','diagnostics_not_granted','runtime_unavailable')`),
    check('generation_attempt_refused_check', sql`(${table.status} = 'refused') = (${table.refusalReason} is not null)`),
    check('generation_attempt_attempt_check', sql`${table.attempt} >= 1`),
    uniqueIndex('generation_attempt_number').on(table.executionId, table.attempt),
    uniqueIndex('generation_attempt_version').on(table.codeVersionId).where(sql`${table.codeVersionId} is not null`),
    uniqueIndex('generation_attempt_call').on(table.callId).where(sql`${table.callId} is not null`),
  ],
);

/** The synthetic stand-in data one execution's tests ran against (FEAT-106). Never the real file. */
export const syntheticFixture = sqliteTable(
  'synthetic_fixture',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    executionId: integer('execution_id').notNull().references(() => execution.id, { onDelete: 'cascade' }),
    uploadId: integer('upload_id').notNull().references(() => upload.id, { onDelete: 'cascade' }),
    /** Relative: `scripts/{executionId}/fixtures/<stored_filename>`, the real upload's name by design. */
    filePath: text('file_path').notNull(),
    format: text('format').notNull(),
    sheetCount: integer('sheet_count').notNull().default(1),
    rowCount: integer('row_count').notNull(),
    sampleRowCount: integer('sample_row_count').notNull(),
    byteSize: integer('byte_size').notNull(),
    sha256: text('sha256').notNull(),
    seed: text('seed').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (table) => [
    check('synthetic_fixture_format_check', sql`${table.format} in ('csv','xlsx')`),
    check('synthetic_fixture_byte_size_check', sql`${table.byteSize} >= 0`),
    uniqueIndex('synthetic_fixture_upload').on(table.executionId, table.uploadId),
  ],
);

/**
 * One independent check pass over one sealed code version on one runtime
 * (FEAT-107). This row answers "what was checked, and what does it apply to?":
 * `content_digest` is a deliberate denormalized copy of the bytes checked and
 * `runtime_fingerprint` the runtime they were checked on. The unique index is
 * the schema-level statement of plan §6 — one result per code and runtime.
 */
export const verificationRun = sqliteTable(
  'verification_run',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    executionId: integer('execution_id').notNull().references(() => execution.id, { onDelete: 'cascade' }),
    codeVersionId: integer('code_version_id').notNull().references(() => codeVersion.id, { onDelete: 'cascade' }),
    contentDigest: text('content_digest').notNull(),
    runtimeFingerprint: text('runtime_fingerprint').notNull(),
    /** The JSON the fingerprint was computed from, so a change can be named rather than hashed. */
    runtimeDetail: text('runtime_detail').notNull(),
    status: text('status').notNull().default('running'),
    blockingCount: integer('blocking_count').notNull().default(0),
    advisoryCount: integer('advisory_count').notNull().default(0),
    summary: text('summary'),
    durationMs: integer('duration_ms'),
    startedAt: integer('started_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
    settledAt: integer('settled_at', { mode: 'timestamp' }),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (table) => [
    check('verification_run_status_check', sql`${table.status} in ('running','passed','failed','errored','timed_out','aborted')`),
    check('verification_run_counts_check', sql`${table.blockingCount} >= 0 and ${table.advisoryCount} >= 0`),
    // Settled-ness is one fact, not two fields that can disagree.
    check('verification_run_settled_check', sql`(${table.status} = 'running' and ${table.settledAt} is null) or (${table.status} != 'running' and ${table.settledAt} is not null)`),
    uniqueIndex('verification_run_scope').on(table.codeVersionId, table.runtimeFingerprint),
    index('verification_run_execution').on(table.executionId),
  ],
);

/** One check within a pass. Every key appears on every settled pass: an absent row and a passed check must never look alike. */
export const verificationCheck = sqliteTable(
  'verification_check',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    verificationRunId: integer('verification_run_id').notNull().references(() => verificationRun.id, { onDelete: 'cascade' }),
    checkKey: text('check_key').notNull(),
    status: text('status').notNull(),
    /** Resolved from the gate policy at write time, so a later policy change never rewrites why a run was allowed. */
    isBlocking: integer('is_blocking', { mode: 'boolean' }).notNull(),
    summary: text('summary').notNull(),
    detail: text('detail'),
    durationMs: integer('duration_ms'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (table) => [
    check('verification_check_key_check', sql`${table.checkKey} in ('integrity','safeguard','contract_entrypoint','contract_inputs','contract_outputs','lint','security','tests')`),
    check('verification_check_status_check', sql`${table.status} in ('passed','failed','skipped','errored')`),
    uniqueIndex('verification_check_key').on(table.verificationRunId, table.checkKey),
  ],
);

/** One concrete thing a check found. `message` is tool output about model-written code: untrusted input to the DOM. */
export const verificationFinding = sqliteTable(
  'verification_finding',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    checkId: integer('check_id').notNull().references(() => verificationCheck.id, { onDelete: 'cascade' }),
    ruleCode: text('rule_code').notNull(),
    severity: text('severity').notNull(),
    confidence: text('confidence'),
    /** Relative to the version directory, never absolute. */
    filePath: text('file_path'),
    line: integer('line'),
    column: integer('column'),
    message: text('message').notNull(),
    isBlocking: integer('is_blocking', { mode: 'boolean' }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (table) => [
    check('verification_finding_severity_check', sql`${table.severity} in ('high','medium','low','info')`),
    check('verification_finding_confidence_check', sql`${table.confidence} is null or ${table.confidence} in ('high','medium','low')`),
    index('verification_finding_check').on(table.checkId),
    index('verification_finding_blocking').on(table.checkId).where(sql`${table.isBlocking} = 1`),
  ],
);

/**
 * A person's pre-run authorization (FEAT-107): the row that makes the gate a
 * fact rather than a screen. It binds to the code digest, the runtime
 * fingerprint, and the digest of the exact intent displayed.
 */
export const executionApproval = sqliteTable(
  'execution_approval',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    executionId: integer('execution_id').notNull().references(() => execution.id, { onDelete: 'cascade' }),
    codeVersionId: integer('code_version_id').notNull().references(() => codeVersion.id, { onDelete: 'cascade' }),
    /** NULL for a saved task that started without checks: none ran, so none are named. */
    verificationRunId: integer('verification_run_id').references(() => verificationRun.id, { onDelete: 'cascade' }),
    /** `shown`: the person approved the page. `saved_task`: they started code they had already approved (FEAT-123). */
    basis: text('basis').notNull().default('shown'),
    contentDigest: text('content_digest').notNull(),
    runtimeFingerprint: text('runtime_fingerprint').notNull(),
    intentDigest: text('intent_digest').notNull(),
    decision: text('decision').notNull(),
    acknowledgedWarnings: integer('acknowledged_warnings', { mode: 'boolean' }).notNull().default(false),
    decidedAt: integer('decided_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (table) => [
    check('execution_approval_decision_check', sql`${table.decision} in ('approved','cancelled')`),
    check('execution_approval_basis_check', sql`${table.basis} in ('shown','saved_task') and (${table.basis} = 'saved_task') = (${table.verificationRunId} is null)`),
    // One authorization per execution, so "who said this could run?" has exactly one answer.
    uniqueIndex('execution_approval_granted').on(table.executionId).where(sql`${table.decision} = 'approved'`),
    index('execution_approval_execution').on(table.executionId),
  ],
);

/**
 * The real-data run (FEAT-107). `approval_id` NOT NULL is the gate at the
 * schema level: a run row cannot exist without the approval that authorized
 * it. `stdout`/`stderr` may contain values from the person's real file —
 * stored per memory's logging rule, never logged, and never put in a prompt
 * except through FEAT-105's `recordDiagnosticTransmission`.
 */
export const scriptRun = sqliteTable(
  'script_run',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    executionId: integer('execution_id').notNull().references(() => execution.id, { onDelete: 'cascade' }),
    codeVersionId: integer('code_version_id').notNull().references(() => codeVersion.id, { onDelete: 'cascade' }),
    approvalId: integer('approval_id').notNull().references(() => executionApproval.id, { onDelete: 'cascade' }),
    contentDigest: text('content_digest').notNull(),
    /** Re-probed immediately before the run, never copied from the approval. */
    runtimeFingerprint: text('runtime_fingerprint').notNull(),
    /** Relative to the data root: `runs/{executionId}`. */
    dirPath: text('dir_path').notNull(),
    inputManifest: text('input_manifest').notNull(),
    status: text('status').notNull().default('running'),
    exitCode: integer('exit_code'),
    stdout: text('stdout'),
    stderr: text('stderr'),
    outputTruncated: integer('output_truncated', { mode: 'boolean' }).notNull().default(false),
    manifestPresent: integer('manifest_present', { mode: 'boolean' }),
    /** The verbatim declaration the script wrote. Generated-code output: untrusted. */
    manifestJson: text('manifest_json'),
    declaredOutputCount: integer('declared_output_count'),
    producedOutputCount: integer('produced_output_count'),
    outputByteCount: integer('output_byte_count'),
    limitBreached: text('limit_breached'),
    runtimeLockDigest: text('runtime_lock_digest'),
    durationMs: integer('duration_ms'),
    /** FEAT-109: artifact rows registered from this run; NULL until registration runs. */
    artifactCount: integer('artifact_count'),
    /** FEAT-109: files left in `output/` that produced no artifact row (disallowed extension, failed move, or the per-run cap); NULL until registration runs. Non-zero is shown to the person. */
    unregisteredOutputCount: integer('unregistered_output_count'),
    startedAt: integer('started_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
    settledAt: integer('settled_at', { mode: 'timestamp' }),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (table) => [
    check('script_run_status_check', sql`${table.status} in ('running','succeeded','failed','errored','timed_out','aborted')`),
    check('script_run_settled_check', sql`(${table.status} = 'running' and ${table.settledAt} is null) or (${table.status} != 'running' and ${table.settledAt} is not null)`),
    check('script_run_limit_breached_check', sql`${table.limitBreached} is null or ${table.limitBreached} in ('time','memory','output_bytes','output_files')`),
    check('script_run_time_status_check', sql`${table.limitBreached} is not 'time' or ${table.status} = 'timed_out'`),
    uniqueIndex('script_run_execution').on(table.executionId),
  ],
);

/**
 * What Auto-Mate measured about one run's outputs (FEAT-117). `evidence_json`
 * is a `ResultEvidenceFacts` object: counts and column names, never a cell
 * value, and never logged. A run is found through `script_run`; a second link
 * to the execution could disagree with it.
 */
export const resultEvidence = sqliteTable('result_evidence', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  scriptRunId: integer('script_run_id').notNull().references(() => scriptRun.id, { onDelete: 'cascade' }),
  status: text('status').notNull(),
  /** NULL only when everything was measured. */
  reason: text('reason'),
  evidenceJson: text('evidence_json').notNull(),
  durationMs: integer('duration_ms').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
}, (table) => [
  check('result_evidence_status_check', sql`${table.status} in ('measured','partial','unavailable')`),
  check('result_evidence_reason_check', sql`${table.reason} is null or ${table.reason} in ('time_limit','row_limit','unreadable_file','stopped','internal')`),
  check('result_evidence_measured_check', sql`(${table.status} = 'measured') = (${table.reason} is null)`),
  check('result_evidence_duration_check', sql`${table.durationMs} >= 0`),
  uniqueIndex('result_evidence_script_run').on(table.scriptRunId),
]);

/** One prepared, fingerprinted runtime scope. Historical rows survive task deletion. */
export const runtimeEnvironment = sqliteTable('runtime_environment', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  kind: text('kind').notNull(),
  specDigest: text('spec_digest').notNull(),
  lockDigest: text('lock_digest').notNull(),
  pythonVersion: text('python_version').notNull(),
  uvVersion: text('uv_version').notNull(),
  platform: text('platform').notNull(),
  arch: text('arch').notNull(),
  status: text('status').notNull().default('preparing'),
  fingerprint: text('fingerprint'),
  packageJson: text('package_json'),
  launcherDigest: text('launcher_digest'),
  failureReason: text('failure_reason'),
  durationMs: integer('duration_ms'),
  preparedAt: integer('prepared_at', { mode: 'timestamp' }),
  /** The added libraries this environment holds (FEAT-123). NULL for the two included environments. */
  librarySetId: integer('library_set_id').references(() => librarySet.id, { onDelete: 'restrict' }),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
}, (table) => [
  check('runtime_environment_kind_check', sql`${table.kind} in ('script','verify')`),
  check('runtime_environment_status_check', sql`${table.status} in ('preparing','ready','failed','aborted')`),
  check('runtime_environment_settled_check', sql`(${table.status} = 'preparing' and ${table.preparedAt} is null) or (${table.status} != 'preparing' and ${table.preparedAt} is not null)`),
  check('runtime_environment_ready_check', sql`(${table.status} = 'ready' and ${table.fingerprint} is not null and ${table.packageJson} is not null) or (${table.status} != 'ready' and ${table.fingerprint} is null and ${table.packageJson} is null)`),
  uniqueIndex('runtime_environment_scope').on(table.kind, table.specDigest, table.lockDigest, table.platform, table.arch),
  index('runtime_environment_fingerprint').on(table.fingerprint),
  index('runtime_environment_ready').on(table.kind).where(sql`${table.status} = 'ready'`),
]);

/**
 * One exact combination of included and added libraries (FEAT-123). It belongs
 * to the installation and holds no personal data. `pyproject` and `lock_text`
 * are all that is needed to build the same environment again.
 */
export const librarySet = sqliteTable('library_set', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  digest: text('digest').notNull(),
  /** JSON list of the normalized names that were asked for. */
  requested: text('requested').notNull(),
  pyproject: text('pyproject').notNull(),
  lockText: text('lock_text').notNull(),
  /** JSON list of `LibraryRecord`: what the checks found about each added library. */
  checks: text('checks').notNull(),
  /** JSON of problems reported after it was added. NULL until looked up. */
  warnings: text('warnings'),
  warningsCheckedAt: integer('warnings_checked_at', { mode: 'timestamp' }),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
}, (table) => [uniqueIndex('library_set_digest').on(table.digest)]);

/** A library the person agreed to, so that the app does not ask again (FEAT-123). */
export const allowedLibrary = sqliteTable('allowed_library', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  /** Normalized name. */
  name: text('name').notNull(),
  /** Where PyPI said it was built when they agreed. NULL when it did not say. */
  origin: text('origin'),
  allowedAt: integer('allowed_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
}, (table) => [uniqueIndex('allowed_library_name').on(table.name)]);

/**
 * One registered output file (FEAT-109, D12). The file lives at `file_path`,
 * RELATIVE to the data root: `artifacts/{task_id}/{id}{extension}`. The id is
 * in the path; `filename` is model-authored text used only as a display label
 * and download name, never as a path component. `mime_type` and `render_mode`
 * are derived by the application from `type` + `extension` through
 * `ARTIFACT_TYPE_POLICY`, never sniffed and never the model's word.
 * `title`/`description` are untrusted and rendered as text. `content_scan`
 * holds counts only, never a cell value. Rows go with their task, execution,
 * or run by cascade; the file is removed by the artifact sweeper, because
 * SQLite cascades do not touch the filesystem. No `saved` flag and no tags:
 * the standalone library that would use them is deferred (D08).
 */
export const artifact = sqliteTable(
  'artifact',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    executionId: integer('execution_id').notNull().references(() => execution.id, { onDelete: 'cascade' }),
    taskId: integer('task_id').notNull().references(() => task.id, { onDelete: 'cascade' }),
    scriptRunId: integer('script_run_id').notNull().references(() => scriptRun.id, { onDelete: 'cascade' }),
    filename: text('filename').notNull(),
    filePath: text('file_path').notNull(),
    type: text('type').notNull(),
    extension: text('extension').notNull(),
    mimeType: text('mime_type').notNull(),
    renderMode: text('render_mode').notNull(),
    declared: integer('declared', { mode: 'boolean' }).notNull().default(true),
    /** The person marked it (FEAT-120). It never extends how long the output is kept. */
    favorite: integer('favorite', { mode: 'boolean' }).notNull().default(false),
    title: text('title'),
    description: text('description'),
    byteSize: integer('byte_size').notNull(),
    sha256: text('sha256').notNull(),
    contentScan: text('content_scan'),
    registeredAt: integer('registered_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (table) => [
    check('artifact_type_check', sql`${table.type} in ('csv','xlsx','json','text','markdown','html','plotly-html','image','pdf')`),
    check('artifact_render_mode_check', sql`${table.renderMode} in ('table','image','markdown','text','sandboxed_html','sandboxed_pdf','download_only')`),
    check('artifact_byte_size_check', sql`${table.byteSize} >= 0`),
    index('artifact_execution').on(table.executionId),
    index('artifact_task').on(table.taskId),
    uniqueIndex('artifact_run_filename').on(table.scriptRunId, table.filename),
  ],
);

/** A small tool the person accepted (FEAT-125). It outlives the task that made it. */
export const miniApp = sqliteTable('mini_app', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  /** NULL means not pinned. */
  pinnedAt: integer('pinned_at', { mode: 'timestamp' }),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
}, (table) => [
  check('mini_app_name_check', sql`length(trim(${table.name})) between 1 and 80`),
  index('mini_app_pinned').on(table.pinnedAt).where(sql`${table.pinnedAt} is not null`),
]);

/** One accepted copy of an app's file. Append-only, and the highest number is the current one. Triggers refuse every change except clearing the source run. */
export const miniAppVersion = sqliteTable('mini_app_version', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  appId: integer('app_id').notNull().references(() => miniApp.id, { onDelete: 'cascade' }),
  versionNumber: integer('version_number').notNull(),
  /** Exactly what the AI submitted, without the helper. */
  html: text('html').notNull(),
  sha256: text('sha256').notNull(),
  byteSize: integer('byte_size').notNull(),
  /** The AI's description: untrusted text. */
  summary: text('summary').notNull(),
  sourceExecutionId: integer('source_execution_id').references(() => execution.id, { onDelete: 'set null' }),
  /** Set only on a restored copy. */
  restoredFromVersionNumber: integer('restored_from_version_number'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
}, (table) => [
  check('mini_app_version_number_check', sql`${table.versionNumber} >= 1`),
  check('mini_app_version_digest_check', sql`length(${table.sha256}) = 64`),
  check('mini_app_version_size_check', sql`${table.byteSize} >= 0`),
  uniqueIndex('mini_app_version_number').on(table.appId, table.versionNumber),
  uniqueIndex('mini_app_version_source').on(table.sourceExecutionId).where(sql`${table.sourceExecutionId} is not null`),
]);

/** What an app saved for the person. Kept apart from its versions, so a new version does not erase it. */
export const miniAppData = sqliteTable('mini_app_data', {
  appId: integer('app_id').primaryKey().references(() => miniApp.id, { onDelete: 'cascade' }),
  /** JSON text. NULL after clearing. */
  value: text('value'),
  byteSize: integer('byte_size').notNull(),
  /** Goes up on every save and every clear, so an old tab can never match by chance. */
  revision: integer('revision').notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
}, (table) => [
  check('mini_app_data_size_check', sql`${table.byteSize} >= 0`),
  check('mini_app_data_revision_check', sql`${table.revision} >= 1`),
]);

/** One file the AI submitted during a run. The rows are also the run's attempt count. */
export const miniAppCandidate = sqliteTable('mini_app_candidate', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  executionId: integer('execution_id').notNull().references(() => execution.id, { onDelete: 'cascade' }),
  attempt: integer('attempt').notNull(),
  status: text('status').notNull(),
  name: text('name').notNull(),
  summary: text('summary').notNull(),
  /** Empty for a file over the size limit, whose real size is in `byte_size`. */
  html: text('html').notNull(),
  sha256: text('sha256').notNull(),
  byteSize: integer('byte_size').notNull(),
  /** JSON array of rule names. */
  problems: text('problems').notNull(),
  /** The app's current version when the run was built. NULL for a new app. */
  baseVersionNumber: integer('base_version_number'),
  openCheck: text('open_check').notNull().default('pending'),
  /** JSON: kind, error type, line, and blocked rule. Never the error's message. */
  openProblem: text('open_problem'),
  checkedAt: integer('checked_at', { mode: 'timestamp' }),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
}, (table) => [
  check('mini_app_candidate_status_check', sql`${table.status} in ('refused','passed')`),
  check('mini_app_candidate_attempt_check', sql`${table.attempt} >= 1`),
  check('mini_app_candidate_open_check', sql`${table.openCheck} in ('pending','passed','failed')`),
  check('mini_app_candidate_open_status_check', sql`${table.status} = 'passed' or ${table.openCheck} = 'pending'`),
  check('mini_app_candidate_checked_check', sql`(${table.openCheck} = 'pending') = (${table.checkedAt} is null)`),
  uniqueIndex('mini_app_candidate_attempt').on(table.executionId, table.attempt),
  uniqueIndex('mini_app_candidate_passed').on(table.executionId).where(sql`${table.status} = 'passed'`),
]);

/** Accepted results of this task go to this app. NULL once the app is deleted. */
export const miniAppTask = sqliteTable('mini_app_task', {
  taskId: integer('task_id').primaryKey().references(() => task.id, { onDelete: 'cascade' }),
  appId: integer('app_id').references(() => miniApp.id, { onDelete: 'set null' }),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
}, (table) => [index('mini_app_task_app').on(table.appId)]);
