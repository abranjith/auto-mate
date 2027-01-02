export { AutoMateError } from './errors/automate-error';
export { canonicalStringify } from './disclosure/canonical-json';
export * from './evidence/index';
export * from './reuse/index';
export * from './errors/reuse-errors';
export * from './contracts/template-api';
export * from './disclosure/index';
export * from './contracts/disclosure-api';
export * from './errors/disclosure-errors';
export { ERROR_CODES } from './errors/error-codes';
export {
  MAX_GENERATION_ATTEMPTS,
  GENERATION_TIMEOUT_MS,
  TEST_RUN_TIMEOUT_MS,
  UV_SYNC_TIMEOUT_MS,
  MAX_GENERATION_COST_USD,
  MAX_SCRIPT_BYTES,
  FIXTURE_ROW_COUNT,
  MAX_GUIDANCE_CHARS,
  MAX_CODE_PATH_CHARS,
  MAX_CODE_PATH_DEPTH,
  FIXTURE_PREVIEW_ROWS,
  sha256Hex,
  CODE_VERSION_STATUSES,
  CODE_FILE_ROLES,
  computeVersionDigest,
  countLines,
  shortDigest,
  validateCodePath,
  describeAttempt,
  summarizeAttempts,
  buildSyntheticFixture,
  renderCodeContract,
  MANIFEST_FILENAME,
  SYNTHETIC_DATA_WARNING,
  OUTPUT_CONTRACT_RULES,
  MAP_RULE,
} from './generation/index';
export type { CodeVersionStatus, CodeFileRole, DigestInput, AttemptSummaryInput, AttemptSummaryOptions, SyntheticColumn, SyntheticSource, SyntheticTable, SyntheticOptions, CodeContractContext, ContractInputFile } from './generation/index';
export type { PythonRunner, PythonRunRequest, PythonRunResult, PythonRunOutcome, PythonRuntimeInfo } from './execution/index';
export * from './execution/runtime-limits';
export * from './execution/runtime-environment';
export * from './contracts/runtime-api';
export * from './errors/runtime-errors';
export * from './libraries/index';
export * from './errors/library-errors';
export {
  ARTIFACT_TYPES,
  ATTEMPT_STATUSES,
  REFUSAL_REASONS,
  GENERATION_OUTCOMES,
  ArtifactTypeSchema,
  CodeVersionStatusSchema,
  CodeFileRoleSchema,
  AttemptStatusSchema,
  RefusalReasonSchema,
  GenerationOutcomeSchema,
  DeclaredInputSchema,
  DeclaredOutputSchema,
  CodeFileSchema,
  CodeVersionSummarySchema,
  CodeVersionDetailSchema,
  GenerationAttemptSchema,
  FixturePreviewTableSchema,
  SyntheticFixtureSchema,
  RetryRequestSchema,
  WriteScriptArgsSchema,
  WriteTestArgsSchema,
  RunTestsArgsSchema,
  FinalizeScriptArgsSchema,
  CodeVersionListResponseSchema,
  GenerationAttemptListResponseSchema,
  GenerationLimitsSchema,
  SyntheticFixtureListResponseSchema,
} from './contracts/generation-api';
export type {
  ArtifactType,
  AttemptStatus,
  RefusalReason,
  GenerationOutcome,
  DeclaredInput,
  DeclaredOutput,
  CodeFile,
  CodeVersionSummary,
  CodeVersionDetail,
  GenerationAttempt,
  FixturePreviewTable,
  SyntheticFixture,
  RetryRequest,
  WriteScriptArgs,
  WriteTestArgs,
  FinalizeScriptArgs,
  CodeVersionListResponse,
  GenerationAttemptListResponse,
  GenerationLimits,
  SyntheticFixtureListResponse,
  CodeFileView,
  CodeVersionView,
  GenerationAttemptView,
} from './contracts/generation-api';
export {
  GenerationAttemptsExhaustedError,
  GenerationTimeoutError,
  GenerationCostLimitError,
  CodeVersionNotFoundError,
  CodeVersionImmutableError,
  CodeVersionNotFinalError,
  InvalidCodePathError,
  CodeTooLargeError,
  PythonRuntimeUnavailableError,
  FixtureGenerationError,
  ExecutionNotRetryableError,
  formatDurationMs,
} from './errors/generation-errors';
export {
  ValidationError,
  ConfigurationError,
  RepositoryError,
} from './errors/index';
export {
  TaskNotFoundError,
  ExecutionNotFoundError,
  ExecutionNotRunningError,
  ExecutionInterruptedError,
  ExecutionLimitReachedError,
} from './errors/conversation-errors';
export {
  AgentStartupError,
  AgentModelNotFoundError,
  AgentAuthUnavailableError,
  AgentSignInExpiredError,
  AgentSessionStartFailedError,
  AgentConfigInvalidError,
} from './errors/agent-errors';
export {
  UploadNotFoundError,
  UploadFileMissingError,
  UploadTooLargeError,
  UploadLimitReachedError,
  UnsupportedFileFormatError,
  UploadAlreadyAttachedError,
  EmptyFileError,
  ParseFailedError,
  ParseTimeoutError,
  TooManyColumnsError,
  WorkbookTooLargeError,
  NoTabularContentError,
  formatBytes,
  uploadTooLargeMessage,
  uploadLimitMessage,
  XLS_RESAVE_MESSAGE,
  UNSUPPORTED_FORMAT_MESSAGE,
} from './errors/ingestion-errors';
export type { ParseLocation } from './errors/ingestion-errors';
export { HealthResponseSchema, ApiErrorSchema } from './contracts/health';
export type { HealthResponse, ApiError } from './contracts/health';
export type {
  AgentProvider,
  AgentSession,
  AgentSessionOptions,
  AgentModelSelection,
  AgentAuthSelection,
  AgentAuthSource,
  AgentEvent,
  AgentRunResult,
  AgentUsage,
  AgentError,
  AgentToolDefinition,
} from './agent/index';
export { createSanitizer } from './agent/index';
export type { Sanitizer, SanitizerOptions } from './agent/index';
export {
  AgentConfigSchema,
  AgentConfigUpdateSchema,
  DEFAULT_AGENT_CONFIG,
  AGENT_CONFIG_VERSION,
} from './agent/index';
export type { AgentConfig, AgentConfigUpdate } from './agent/index';
export {
  AgentConfigResponseSchema,
  ProviderCatalogEntrySchema,
  ProviderCatalogResponseSchema,
  ConnectionTestResponseSchema,
  CredentialSourceSchema,
  SignInMethodSchema,
} from './contracts/agent-api';
export type {
  SignInMethod,
  AgentConfigResponse,
  ProviderCatalogEntryResponse,
  ProviderCatalogResponse,
  ConnectionTestResponse,
} from './contracts/agent-api';
export {
  ConversationEventSchema,
  AGENT_EVENT_TYPES,
  CONVERSATION_EVENT_KINDS,
  EXECUTION_STATUSES,
  TERMINAL_STATUSES,
  PARKED_STATUSES,
  RESTART_SURVIVING_STATUSES,
  INTERRUPTED_ON_RESTART,
  SURVIVES_RESTART,
  INTERRUPTION_MESSAGES,
  consumesConcurrencySlot,
  survivesRestart,
  TRANSITIONS,
  canTransition,
  applyTransition,
  isTerminal,
  ServerToClientMessageSchema,
  WS_CLOSE,
  executionSocketPath,
} from './conversation/index';
export type {
  ConversationEvent,
  ConversationEventKindRow,
  UnnumberedConversationEvent,
  ExecutionStatus,
  ServerToClientMessage,
} from './conversation/index';
export {
  CreateTaskRequestSchema,
  TaskSchema,
  ExecutionSummarySchema,
  TaskResponseSchema,
  CreateTaskResponseSchema,
  ConversationEventPageSchema,
  AbortResponseSchema,
} from './contracts/task-api';
export type {
  CreateTaskRequest,
  Task,
  ExecutionSummary,
  TaskResponse,
  CreateTaskResponse,
  ConversationEventPage,
} from './contracts/task-api';
export {
  FILE_FORMATS,
  INFERRED_TYPES,
  PROFILE_STATUSES,
  PROFILE_NOTE_CODES,
  TRUNCATION_STEPS,
  FileFormatSchema,
  InferredTypeSchema,
  ProfileStatusSchema,
  ProfileNoteSchema,
  ColumnStatsSchema,
  ColumnProfileSchema,
  CsvDialectSchema,
  TableProfileSchema,
  DisclosedColumnSchema,
  DisclosedTableSchema,
  TruncationSchema,
  DisclosurePayloadSchema,
  UploadSchema,
  UploadResponseSchema,
  UploadListResponseSchema,
  DeleteUploadResponseSchema,
} from './contracts/upload-api';
export type {
  FileFormat,
  InferredType,
  ProfileStatus,
  ProfileNoteCode,
  TruncationStep,
  ProfileNote,
  NumericStats,
  TemporalStats,
  StringStats,
  ColumnStats,
  TopValue,
  ColumnProfile,
  CsvDialectInfo,
  TableProfile,
  DisclosedColumn,
  DisclosedTable,
  Truncation,
  DisclosurePayload,
  Upload,
  UploadResponse,
  UploadListResponse,
  DeleteUploadResponse,
} from './contracts/upload-api';
export {
  SAMPLE_ROW_COUNT,
  SAMPLE_CELL_MAX_CHARS,
  DISCLOSURE_MAX_BYTES,
  CARDINALITY_TRACKING_CAP,
  TOP_VALUES_COUNT,
  NUMERIC_RESERVOIR_SIZE,
  TRACKED_VALUE_MAX_CHARS,
  TRUNCATION_MARKER,
  PROBE_BYTES,
  HEADER_SCAN_ROWS,
  UPLOAD_LIMIT_DEFAULTS,
  ACCEPTED_UPLOAD_EXTENSIONS,
  detectFileFormat,
  extensionOf,
  zipEntryNames,
  detectEncoding,
  detectBom,
  decodeProbe,
  isValidUtf8,
  sniffCsvDialect,
  splitRecords,
  CSV_DELIMITERS,
  isHeaderRow,
  type HeaderBasis,
  type ProfiledColumnSource,
  findSheetHeader,
  resolveColumnNames,
  isBlankRow,
  classifyCell,
  cellSourceType,
  cellText,
  matchTemporal,
  parseNumber,
  parseDecimalComma,
  findProfiledColumn,
  TypeTally,
  TYPE_THRESHOLD,
  TEMPORAL_PATTERNS,
  NATIVE_TEMPORAL_FORMAT,
  ColumnAccumulator,
  percentile,
  profileTable,
  truncateCell,
  seededRandom,
  hash128,
  buildDisclosurePayload,
  estimatePayloadBytes,
  utf8ByteLength,
  MAX_NOTES_PER_TABLE,
} from './ingestion/index';
export type {
  FormatHints,
  EncodingDetection,
  TextEncodingName,
  CsvDialect,
  CsvDelimiter,
  CsvQuote,
  CsvLineEnding,
  ColumnName,
  HeaderDecision,
  SheetHeaderScan,
  CellValue,
  CellKind,
  CellSourceType,
  ResolvedType,
  TemporalReadings,
  ColumnSummary,
  AccumulatorOptions,
  TableSource,
  SourceFacts,
  TableMeta,
  ProfileOptions,
  DisclosureUpload,
  DisclosureOptions,
} from './ingestion/index';
// FEAT-107: independent verification, the approval gate, the real-data run, and the post-run review.
export * from './verification/index';
export * from './contracts/verification-api';
export * from './errors/verification-errors';
// FEAT-109: artifact types, rendering postures, safety constants, run outcomes, and the artifact API.
export * from './artifacts/index';
export * from './contracts/artifact-api';
export * from './errors/artifact-errors';
// FEAT-110: task-level history, run provenance summaries, and recovery wording.
export * from './history/index';
export * from './contracts/history-api';
export * from './errors/history-errors';
// FEAT-116: signing in, connection problems, and the guided first run.
export * from './agent/provider-problem';
export * from './contracts/credential-api';
export * from './contracts/setup-api';
export * from './setup/index';
export * from './maps/index';
// FEAT-119: the home page.
export * from './contracts/home-api';
// FEAT-120: the results library.
export { ResultItemSchema, ResultsPageSchema, ResultsQuerySchema } from './contracts/results-api';
export type { ResultItem, ResultsPage, ResultsQuery } from './contracts/results-api';
// FEAT-125: mini apps.
export {
  APP_BLOCKED_DIRECTIVES, APP_CLOSE_WAIT_MS, APP_DATA_BROWSERS, APP_DOCTYPE, APP_ERROR_NAMES, APP_HELLO, APP_MAX_MESSAGES_PER_SECOND,
  APP_MAX_REQUESTS_PER_SECOND, APP_OPEN_SETTLE_MS, APP_OPEN_TIMEOUT_MS, APP_PROBLEM_KINDS, APP_REPLY_TIMEOUT_MS, APP_RULES, APP_SAVE_COMBINE_MS,
  APP_SAVE_REFUSALS, AppMessageSchema, AppProblemSchema, MAX_APP_CHANGE_CHARS, MAX_APP_DATA_BYTES, MAX_APP_HTML_BYTES, MAX_APP_NAME_CHARS,
  MAX_APP_SUMMARY_CHARS, MAX_PINNED_APPS, boundAppProblem, canKeepAppData, checkAppHtml, describeAppProblem, renderAppContract,
} from './mini-apps/index';
export type { AppCheckProblem, AppCheckResult, AppContractContext, AppMessage, AppProblem, AppProblemKind, AppReply, AppRule, AppSaveRefusal, AppSaveResult, BrowserBrand } from './mini-apps/index';
export {
  APP_FIX_REQUEST, APP_OPEN_ELSEWHERE, APP_SAVING_OFF, APP_STORAGE_FULL, APP_TRIAL_NOTICE, appNameProblem, describeAppSending, describeOpenProblem,
} from './mini-apps/index';
export {
  AppCandidateSchema, AppDataSchema, AppDetailSchema, AppListPageSchema, AppPageQuerySchema, AppVersionPageSchema, ChangeAppRequestSchema, ChangeAppResponseSchema,
  ClearAppDataRequestSchema, DeleteAppResponseSchema, OpenCheckRequestSchema, PinAppRequestSchema, PinnedAppsSchema, RestoreAppVersionRequestSchema,
  SaveAppDataRequestSchema, SaveAppDataResponseSchema,
} from './contracts/mini-app-api';
export type {
  AppCandidate, AppData, AppDetail, AppListItem, AppListPage, AppVersionItem, AppVersionPage, ChangeAppRequest, ChangeAppResponse, DeleteAppResponse,
  OpenCheckRequest, PinnedApps, SaveAppDataRequest, SaveAppDataResponse,
} from './contracts/mini-app-api';
export {
  MiniAppChangedError, MiniAppDataConflictError, MiniAppDataTooLargeError, MiniAppHasOpenChangeError, MiniAppNotCheckedError, MiniAppNotFoundError,
  MiniAppNotReadyError, MiniAppVersionNotFoundError,
} from './errors/mini-app-errors';
