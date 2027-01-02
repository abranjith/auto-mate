# @automate/core

Browser-safe contracts shared by the Auto-Mate server and web app. This package has no Node built-ins.

From the repository root, run `pnpm install`, then `pnpm --filter @automate/core test` or `pnpm --filter @automate/core typecheck`.

Key exports are `HealthResponseSchema`, `ApiErrorSchema`, the corresponding TypeScript types, `AutoMateError`, and the `ValidationError`, `ConfigurationError`, and `RepositoryError` subclasses. `AutoMateError.toJSON()` returns the public error envelope without private details or stack traces.

## Saved tasks and reruns

`src/reuse/` holds the browser-safe FEAT-111 logic: `buildInputContract` records input shape and answered decisions without sample rows; `checkCompatibility` compares a new profile with that contract; `validateMapping` and `renderMappingInstructions` turn repair choices into reviewed prompt text; `resolveAsOf` pins a run's business date. `contracts/template-api.ts` defines the saved-task routes and responses. Compatibility is a structural check, not a claim that a column has the same meaning. See [Save and rerun](../../docs/features/save-and-rerun.md).

## Agent provider seam

`packages/core/src/agent/` defines the contract between Auto-Mate and any AI coding agent SDK, and holds two invariants: **no provider SDK type may be imported here**, and **no `AgentEvent` member may be added without a named consumer in a later feature**.

- `AgentProvider`, `AgentSession`, `AgentSessionOptions`, `AgentEvent`, `AgentRunResult`, `AgentUsage`, `AgentError` — the seam itself. `AgentEvent` is a closed union of `tool_started`, `tool_finished`, `assistant_text`, `turn_finished`, and `failed`; every member is JSON-serializable.
- `createSanitizer(options)` — the four-pass boundary sanitizer (`exact-match scrub`, shape-based redaction, path scrubbing, bounded truncation). Pure, browser-safe, and deterministic. **Only the exact-match scrub is a guarantee**; the shape pass is a heuristic.
- `AgentConfigSchema`, `AgentConfigUpdateSchema`, `DEFAULT_AGENT_CONFIG` — the application-owned provider selection. It never contains credential material.
- `AgentStartupError` and its subclasses `AgentModelNotFoundError`, `AgentAuthUnavailableError`, `AgentProviderUnavailableError`, `AgentSessionStartFailedError`, and `AgentConfigInvalidError`, each carrying a stable `AGENT_*` code.

See [AI provider configuration](../../docs/features/provider-configuration.md) for the full reference.

## Disclosure and clarification

`packages/core/src/disclosure/` is the browser-safe policy boundary. `renderDisclosureText` is the single deterministic rendering authority for the bytes a person reviews and the bytes a provider receives. `canonicalStringify` supports stable digests; `evaluateConsent` explains digest, recipient, scope, and revocation mismatches; `classifyFindings` turns profile facts into at most three required decisions plus disclosed defaults; and `filterDiagnostics` is a default-deny allowlist that drops unrecognized output and masks literals.

`assemblePromptContext` is the single chokepoint for strings entering a provider prompt. Its only source kinds are the person's request, an approved disclosure snapshot, filtered diagnostics covered by consent, and application-authored context. Adding another source is a disclosure-policy change.

Shared TypeBox contracts cover previews, consents, receipts, clarification batches and answers, and the task-creation acknowledgement. The provider seam accepts SDK-free `AgentToolDefinition` objects; the server adapter performs provider-specific mapping.

## Ingestion

`packages/core/src/ingestion/` is the pure, browser-safe half of FEAT-104. It works over byte buffers and row iterators, with no file handles and no Node built-ins. It contains:

- `detectFileFormat`, `detectEncoding`, and `sniffCsvDialect`: content-based detection with confidences.
- `classifyCell` and `TypeTally`: type inference, including the day/month versus month/day ambiguity rule.
- `ColumnAccumulator`: Welford statistics, a SHA-256-seeded reservoir, and a value map discarded at 1,000 distinct values.
- `profileTable`: single-pass table profiling.
- `buildDisclosurePayload`: the 64 KiB bounded payload with its recorded degradation ladder.

`limits.ts` holds the D04 policy constants and the D14 provisional defaults. `contracts/upload-api.ts` holds the upload, profile, and payload schemas. `errors/ingestion-errors.ts` holds the eleven typed ingestion errors and the size and cap messages the browser reuses. See [CSV and XLSX Ingestion and Profiling](../../docs/features/csv-xlsx-ingestion.md).

## Code generation

`packages/core/src/generation/` is the browser-safe half of FEAT-106. Like the rest of this package, it has no Node built-ins.

- `computeVersionDigest(files)` is a code version's identity: SHA-256 over the canonical JSON of `[{path, sha256}]` sorted by path. It uses the synchronous, browser-safe `sha256Hex`, and a server test asserts parity with `node:crypto`. FEAT-107 binds verification to this digest.
- `validateCodePath(path, role)` is the one path rule the tool boundary and the repository share: relative, forward slashes, at most two levels, `.py`, pytest naming for tests only, and `output/` reserved.
- `buildSyntheticFixture(profile, { rowCount, seed })` builds test data from a profile or disclosed table, never from a path. Every literal in its output is either a cell of the approved disclosure payload or a value it invented. It is deterministic for a given seed. It never repeats a sample value in a high-cardinality column.
- `renderCodeContract(context)` is the only place the code-generation instructions exist. It contains no absolute path and states that test data is synthetic (`SYNTHETIC_DATA_WARNING`).
- `summarizeAttempts` and `describeAttempt` give the plain-English wording shared by the API, the transcript, and the run outcome panel. `limits.ts` holds the provisional D14 defaults.

`packages/core/src/execution/python-runner.ts` is the `PythonRunner` seam that FEAT-108 fills: `probe()`, `ensureEnvironment(signal)`, and `run(request)`, types only. A type-level test pins it at three methods. `stdout` and `stderr` in its results are raw, untrusted output, and they must pass `filterDiagnostics` before reaching any prompt.

`contracts/generation-api.ts` holds the REST shapes and the parameter schemas of the tools that write, test, and finish code. `errors/generation-errors.ts` holds the eleven typed generation errors. `conversation-event.ts` adds `code_version_sealed`, `test_run_finished`, and `generation_settled`, none of which carries code or diagnostic text. `AgentToolDefinition.redactArgsInEvents` names tool arguments the transcript replaces with their size. See [Code Generation and Repair](../../docs/features/code-generation-repair.md).

## Maps

`packages/core/src/maps/` decides what to say about a map before a run starts. It is pure and sends nothing anywhere.

- `hasCoordinateColumns(tables)` is true when one table has a latitude and a longitude column, judged by column name and number range. The disclosure preview returns it as `hasCoordinates`.
- `asksForMap(request)` tells "show them on a map" from "map the old codes to new names" or "a heatmap".
- `describeMapLimit({ request, hasCoordinates })` returns the sentences to show, or `null` when no map was asked for.

## Verification

`packages/core/src/verification/` is the browser-safe half of FEAT-107.

- `decideGate(checks, findings)` in `gate-policy.ts` is the single place "may this run?" is answered. Blocking: a failed test re-run; bandit HIGH severity with HIGH confidence; ruff rules starting `E9`, `F6`, `F7`, or `F82`, or the code `invalid-syntax`; a failed integrity, entrypoint, or declared-output check; a missing input file or column; and any check that could not run. Everything else is advisory. The thresholds are provisional against open D14.
- `safeguard.ts` (FEAT-118) names the six rules generated code is read for before it starts, and holds every sentence about a block, for the person and for the agent. It is the only source of `UNRESTRICTED_RUN_NOTICE`, `UNRESTRICTED_RUN_REMINDER`, and `PILOT_RULES`. The check is not a security boundary.
- `computeRuntimeFingerprint(detail)` and `describeRuntimeChange(before, after)` bind a result to a runtime and name what changed ("Python changed from 3.12.4 to 3.13.1").
- `evaluateApproval(approval, required)` has the same shape as FEAT-105's `evaluateConsent`. An approval covers exactly one code digest, one runtime fingerprint, and one displayed intent. `buildIntentDigest` digests the displayed `RunIntent`, and `RUN_INTENT_CAVEATS` is the only place the gate's warnings exist.
- `summarizeVerification` words the verdict for the API, the transcript, and the UI. `parseOutputManifest` never throws. `feedbackProblem` is the review-feedback rule. `limits.ts` holds the provisional defaults.

`conversation/execution-state.ts` adds `awaiting_approval`, `awaiting_review`, and `rejected`, and fills the `verifying` and `executing` rows. It exports `PARKED_STATUSES` (no concurrency slot) and `survivesRestart` (only the two gates). `contracts/verification-api.ts` holds the REST shapes, and `errors/verification-errors.ts` the eleven typed errors. See [Verification and the Execution Gate](../../docs/features/verification-execution-gate.md).

- `assumptions.ts` (FEAT-117) merges the choices behind a run, each with its source, and words every source. Assumptions stated by the AI are bounded and are text, never instructions.

## Result evidence

`packages/core/src/evidence/` (FEAT-117) describes what Auto-Mate counted about a run's outputs. It has no I/O; the server measures the files.

- `ResultEvidenceSchema` is what is stored and served: a status, a reason when it is incomplete, and the facts for each input and output table.
- `compareTable` and `filledTables` in `compare-tables.ts` decide what may be compared. Rows are set side by side only when exactly one input table holds rows.
- `evidence-wording.ts` holds every sentence about a count. None says why a number changed or that a result is right.
- `parseScriptAccount` in `verification/manifest.ts` reads the script's own notes from the untrusted manifest: at most 10, cut to 300 characters, without control characters. They are a claim and stay apart from the counts.

## Python runtime

`packages/core/src/execution/` holds the browser-safe FEAT-108 runtime contracts and provisional D14 limits. `runtime-environment.ts` describes stored preparation status, limit breaches, and platform capabilities. `describeRuntimeCapabilities(platform)` is the single source for the Linux memory limit and the Windows and macOS memory gaps shown by the server and Settings. `contracts/runtime-api.ts` validates runtime status and preparation responses. `errors/runtime-errors.ts` adds six typed `RUNTIME_*`, `LAUNCHER_INTEGRITY`, `SCRIPT_LIMIT_EXCEEDED`, and `NON_PYTHON_ENTRYPOINT` codes. `PythonRunner` remains the same three-method seam; the server supplies its locked implementation. See [Python Runtime Execution](../../docs/features/python-runtime-execution.md).

## Results and outputs

`packages/core/src/artifacts/` is the single source for what an output file is and how it is shown (FEAT-109). Browser-safe, like the rest of the package.

- `ARTIFACT_TYPE_POLICY` maps each of the nine artifact types (`ARTIFACT_TYPES`, the same list FEAT-107's `contract_outputs` check enforces) to its extension allowlist, one MIME type per extension, its `RenderMode`, and whether it has a text preview. `image` admits png, jpeg, webp, and gif, and never svg. `resolveArtifactType(declaredType, filename)`, `mimeTypeFor`, and `renderModeFor` are the only ways a type, a MIME type, or a render mode is decided; nothing sniffs content.
- `ARTIFACT_CSP`, `SANDBOX_ATTRIBUTE`, `APP_FRAME_POLICY` (the app page's `frame-src`), and `ARTIFACT_CONNECTION_ALLOWLIST` are the preview's containment, each defined once. `describeArtifactSafety(renderMode)` is the only place the preview caveat is worded; the UI renders it verbatim. `sanitizeDownloadFilename` and `buildContentDisposition` turn a model-authored name into a safe download name with an RFC 5987 form. `hasFormulaPrefix` and `FORMULA_PREFIXES` drive the formula count, which is information, not protection.
- `orderRows` puts the cells of a column in order: numbers, dates, then text, blanks last. It never guesses whether the day or the month comes first.
- `describeRunOutcome(run, artifacts)` is plan §6's "failure messages that lead somewhere" as a total function: every status, limit, manifest, and count yields a headline, an optional `describeLimitBreach` sentence, a detail, and next steps that each name a control. `describeDiscrepancies` words declared-versus-written-versus-kept differences.
- `artifacts/results-filter.ts` holds the Results page's filters (FEAT-120): `RESULT_TYPE_GROUPS` puts every output type in exactly one group, and `resultDateBounds` turns calendar days in a time zone into seconds since 1970. `artifactName` is the one rule for what an output is called: its title, or its filename without one. `contracts/results-api.ts` has the schemas.
- `artifacts/limits.ts` holds the six provisional limits; `contracts/artifact-api.ts` the TypeBox schemas for every artifact endpoint; `errors/artifact-errors.ts` the seven artifact error codes.
- `OUTPUT_CONTRACT_RULES` (in `generation/code-contract.ts`) is the self-contained-output text the code contract gives the agent. `CONVERSATION_EVENT_KINDS` lists every transcript kind with its owner and the feature that added it; migration `0007` seeds the `conversation_event_kind` table from it.

See [Results, Outputs, and Downloads](../../docs/features/results-outputs-downloads.md).

## Home

`contracts/home-api.ts` is the closed schema of `GET /api/home`; `HOME_SECTION_LIMIT` is the most rows in one section (FEAT-119). `reuse/manual-time.ts` reads and words the time a person says a task takes by hand: `toManualMinutes` accepts a decimal point or comma, refuses a thousands separator, and returns whole minutes, null for a blank answer, or one sentence on what to enter.

See [Home](../../docs/features/home-page.md).

## Execution history

`packages/core/src/history/` defines the four History groups, page limits, plain-English trigger and run wording, and the restart partition. `describeRunState` is the single source for labels used by the list and run record. `INTERRUPTED_ON_RESTART` includes `waiting`; `SURVIVES_RESTART` contains the approval and review gates. `contracts/history-api.ts` validates list, timeline, record, counts, and deletion responses, while `TaskHasOpenRunError` names an existing open run. These contracts use no Node built-ins. See [Execution History](../../docs/features/execution-history.md).
