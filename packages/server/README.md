# @automate/server

The local Express API, embedded SQLite storage, disclosure gate, provider sessions, and resumable conversation transport for the developer preview.

From the repository root, run `pnpm install`, `pnpm doctor`, then `pnpm --filter @automate/server dev`. The server listens on `127.0.0.1:4317` by default. `AUTOMATE_HOST`, `AUTOMATE_PORT`, `AUTOMATE_HOME`, `AUTOMATE_MAX_CONCURRENT_EXECUTIONS` (provisional default `1`), `AUTOMATE_ALLOWED_ORIGINS`, and `LOG_LEVEL` are optional overrides.

Disclosure and clarification add four provisional D14 limits: `AUTOMATE_MAX_WAITING_EXECUTIONS` (default `5`), `AUTOMATE_MAX_AGENT_CLARIFICATIONS` (default `3`), `AUTOMATE_MAX_PREFLIGHT_DECISIONS` (default `3`), and `AUTOMATE_MAX_DIAGNOSTIC_BYTES` (default `8192`). These are operating defaults, not validated product limits.

`GET /api/health` reports server and database status. Errors use `{ "error": { "code", "message", "correlationId" } }`. `AppMetaRepository` owns access to `app_meta`; migrations are generated offline with `pnpm db:generate` and applied automatically on startup. Storage defaults to `~/.automate/`.

Use `pnpm --filter @automate/server test` and `pnpm --filter @automate/server typecheck` during development. Tests use temporary databases.

## Saved tasks and reruns

`src/reuse/` saves accepted code as immutable revisions, checks new files, materializes a revision for a fresh execution, and handles historical replay and consented AI repair. `ExecutionInputs` resolves the file names that saved code expects. Every execution stores an as-of date; Python processes receive `AUTOMATE_AS_OF`, `AUTOMATE_AS_OF_DATE`, and `AUTOMATE_TIMEZONE`. Compatible saved-code runs make no provider call or transmission, then pass through fresh verification and approval. Repairs require a new disclosure review and do not send saved code to the AI. Generated code still runs with this application's access. The original task can be deleted without removing its saved revision; replay uses today's locked runtime. See [Save and rerun](../../docs/features/save-and-rerun.md) and the [API reference](../../docs/usage.md).

## Execution history and retention

`HomeRepository` counts and lists what Home shows, from existing rows on every read, and `GET /api/home` returns it with the `needs_you` page of `HistoryRepository` (FEAT-119). It logs counts, never a name or an estimate.

`HistoryRepository` reads one latest run per task, pages task lists and run timelines by execution id, and builds small run-record summaries without selecting raw provider logs, transcript payloads, code, or script output. `GET /api/tasks`, `GET /api/tasks/:taskId/runs`, and `GET /api/executions/:id/record` expose these read models; `GET /api/tasks/:taskId` adds `counts` and retains its older unpaginated `executions` array. `DELETE /api/tasks/:taskId` is Origin/Host-guarded. All `/api` responses have `X-Content-Type-Options: nosniff`, and no CORS allow header is set.

`TaskDeletionService` refuses an open run, removes task-owned rows in a transaction, then removes the upload, artifact, run, script, and raw agent-session trees. A directory blocked by an open file is counted in `filesPendingRemoval`; the startup retention sweep retries orphan directories and expires unattached disclosure consents alongside staged uploads. Nothing attached to a task is purged by age. Browser same-origin policy protects reads from other web pages, not from programs or accounts on the computer. See [Execution History](../../docs/features/execution-history.md).

## Agent provider

`src/agent/index.ts` is the **only** agent module the rest of the server imports. It exposes `createAgentProvider(deps)`, the `AgentConfigStore`, `probeProviders`, `runAgentSmoke`, and the in-memory `FakeAgentProvider` that later features' tests build on.

`@earendil-works/pi-coding-agent` (pinned exactly at `1.12.0`) may be imported **only** under `src/agent/adapters/pi/`. An ESLint `no-restricted-imports` rule and the source-text scan in `src/__tests__/agent-boundary.test.ts` both enforce that; a deliberate-violation fixture exists so each guard can be proven to fail.

The adapter builds its Pi environment against pinned paths under the application data root, with `allowModelNetwork: false`, in-memory settings, and a resource loader that yields zero extensions, skills, prompt templates, themes, and context files. `enumerate()` is the assertable evidence for that claim.

`provider-connection.ts` is the seam for everything about signing in; `src/agent/adapters/pi/pi-connection.ts` implements it, and `ScriptedConnection` stands in for it in tests. `SignInService` runs one sign-in at a time from Pi's own questions, `SelectionService` switches between the person's Pi sign-in and the separate one, and `ProviderReadiness` remembers how the last check or run ended. No provider has its own code path; `provider-neutrality.test.ts` fails if product code names one.

The separate sign-in is saved in `~/.automate/pi/auth.json`. `restrict-key-folder.ts` closes the folder to other accounts. That does not keep it from a script Auto-Mate runs, which has the same access as the server.

`GET /api/agent/config`, `/providers`, `/readiness`, and `/personal-sign-in` read; `PUT /config` and `POST /check`, `/use-personal-sign-in`, `/use-separate-sign-in`, `/sign-ins…`, and `/test-connection` act. None returns a credential value, and only `POST /api/agent/sign-ins/:id/answers` accepts one. `src/setup/setup-service.ts` serves `GET /api/setup` and `POST /api/setup/events` and keeps its progress in `app_meta`. `pnpm --filter @automate/server doctor --agent-smoke` opens one real session end to end.

See [AI provider configuration](../../docs/features/provider-configuration.md) for the full reference.

## Task conversations

`src/conversation/` owns the provider-backed `TaskSession`, the live-session registry, assistant-text coalescing, and browser-safe presenters. `src/db/repositories/` is the only data-access path for tasks, executions, and the append-only conversation transcript. Startup reconciles stale active executions before listening and drains live sessions during shutdown.

REST creates tasks, reads task/execution state, replays events, and aborts runs. `src/ws/` attaches a server-to-client WebSocket at `/api/ws/executions/:id?afterSeq=N` for a snapshot plus live tail. State-changing REST routes and WebSocket upgrades validate `Origin` and `Host`; these are local-access controls, not generated-code isolation.

See [Task Description and Conversation Surface](../../docs/features/task-conversation-surface.md) for endpoints, messages, close codes, recovery outcomes, and limits.

## File ingestion

`src/ingestion/index.ts` is the only ingestion module routes and startup import. It holds:

- `upload-intake.ts`: `busboy` multipart intake. It streams one file to disk while counting, hashing, and probing it, and aborts the moment `AUTOMATE_MAX_UPLOAD_BYTES` is passed.
- `upload-file-store.ts`: every upload path, built with `resolveWithin` from sanitized names.
- `csv-reader.ts` and `xlsx-reader.ts`: streaming readers. Workbooks use exceljs's streaming reader only, guarded by inflation and shared-string budgets.
- `profile-service.ts`: read, profile, and persist under `AUTOMATE_PARSE_TIMEOUT_MS`.
- `upload-service.ts`: receive, describe, delete, and attach inside task creation.
- `staged-upload-sweeper.ts`: orphan cleanup at startup and hourly.

Profiling itself is pure code in `@automate/core`. Nothing in `src/ingestion/` imports the agent layer or makes a network call, and `src/__tests__/ingestion-boundary.test.ts` enforces both.

Endpoints: `POST /api/uploads`, `GET`/`DELETE /api/uploads/:id`, `GET /api/uploads/:id/rows` (`UploadTableService`, one page of the file through the same reader and query as an output), `GET /api/tasks/:taskId/uploads`, and `uploadIds` on `POST /api/tasks`.

Limits, all provisional (D14): `AUTOMATE_MAX_UPLOAD_BYTES` (50 MB), `AUTOMATE_MAX_FILES_PER_TASK` (5), `AUTOMATE_MAX_PROFILE_ROWS` (1,000,000), `AUTOMATE_MAX_COLUMNS` (512), `AUTOMATE_PARSE_TIMEOUT_MS` (60000), `AUTOMATE_MAX_SHEETS` (20), `AUTOMATE_MAX_INFLATED_BYTES` (1 GB), and `AUTOMATE_STAGED_UPLOAD_TTL_HOURS` (24).

The ingestion fixture corpus is generated by `src/__tests__/fixtures/ingestion/corpus.ts` and driven end to end by `src/__tests__/ingestion-e2e.test.ts`. See [CSV and XLSX Ingestion and Profiling](../../docs/features/csv-xlsx-ingestion.md).

## Disclosure and clarification API

`GET /api/disclosure/preview?uploadIds=1,2` returns the exact text, digest, recipient, required decisions, applied defaults, and truncation notes. `POST /api/disclosure/consents` re-derives that preview and persists an approval only when the digest still matches. `POST /api/tasks` then requires `disclosureAck` and all required `preflightDecisions` whenever uploads are present. A changed payload, provider, model, or scope reopens the gate.

`GET /api/executions/:id/disclosure` returns transmission receipts and exact approved bytes. `GET /api/executions/:id/clarifications` replays question batches; `POST /api/clarifications/:id/answers` answers a pending batch atomically. Errors use `DISCLOSURE_CONSENT_REQUIRED`, `DISCLOSURE_CONSENT_STALE`, `DISCLOSURE_SCOPE_NOT_GRANTED`, `PREFLIGHT_DECISION_REQUIRED`, `CLARIFICATION_NOT_FOUND`, `CLARIFICATION_NOT_PENDING`, `CLARIFICATION_INVALID_ANSWER`, `CLARIFICATION_LIMIT_REACHED`, and `WAITING_CAPACITY_REACHED`.

`DisclosureRunStrategy` reads the approved snapshot rather than rendering again, records a context receipt before opening the provider, and registers `request_clarification`. A waiting execution frees its normal concurrency slot, remains cancellable through the existing abort route, and is reconciled honestly after restart.

## Code generation and the repair loop

`src/generation/index.ts` is the only generation module routes and startup import; `createGenerationStack` composes it. `CodeGenerationRunStrategy` wraps `DisclosureRunStrategy` for tasks with files: it verifies consent before writing anything, writes synthetic fixtures, adds the code contract to the same prompt, and registers `write_script`, `write_test`, `run_tests`, and `finalize_script` beside `request_clarification`. The agent still has no filesystem, shell, or network tool. Text-only tasks pass straight through to `DisclosureRunStrategy`.

- `code-workspace.ts` stores every file in the execution's draft `code_version`, seals it with a SHA-256 over its file set, and writes the files to `scripts/{executionId}/attempt-{n}/` from the stored rows. The database is authoritative; deleting `scripts/` loses nothing but time.
- `fixture-service.ts` builds each fixture from the approved disclosure payload and writes it to `scripts/{executionId}/fixtures/<stored filename>`. It never opens an upload's stored bytes, and `src/__tests__/generation-e2e.test.ts` has a guard that proves it.
- `tools/run-tests-tool.ts` claims an attempt, checks the diagnostics consent, prepares the Python environment, seals, runs pytest, and sends failure output to the model only through `recordDiagnosticTransmission`. A refusal is recorded and returned, never thrown.
- `generation-budget.ts` counts attempts from the database and keeps the wall clock, paused while the run waits for a person's answer, plus the optional spend cap. `generation-lifecycle.ts` decides how a run settles and appends the one `generation_settled` event.

`src/execution/` holds the production `PythonRunner` behind the unchanged three-method seam. `runtime-provisioner.ts` copies committed manifests, installs the pinned interpreter when missing, and prepares `env/` with `uv sync --locked`. `uv-python-runner.ts` runs generated tests with `uv run --no-sync --locked -- python -m pytest`; approved scripts use the app-owned absolute launcher. `process-runner.ts` bounds captured output and kills the process tree on timeout, cancel, or output growth. `dependency-policy.ts` fixes these script packages: `pandas`, `openpyxl`, `xlsxwriter`, `plotly`, `matplotlib`, `jinja2`, `python-dateutil`, `requests`, `beautifulsoup4`, `lxml`, `pytest`. The lock and pins prevent dependency drift. They do not restrict network or file access; generated code runs with this server's access to the computer.

Limits, all provisional against open D14, as environment variables: `AUTOMATE_MAX_GENERATION_ATTEMPTS` (default `3`), `AUTOMATE_GENERATION_TIMEOUT_MS` (`600000`), `AUTOMATE_MAX_GENERATION_COST_USD` (`0`, which turns the cap off), `AUTOMATE_TEST_RUN_TIMEOUT_MS` (`120000`), `AUTOMATE_UV_SYNC_TIMEOUT_MS` (`300000`), `AUTOMATE_FIXTURE_ROW_COUNT` (`200`), and `AUTOMATE_MAX_SCRIPT_BYTES` (`262144`).

Endpoints: `GET /api/executions/:id/code-versions`, `GET /api/code-versions/:id`, `GET /api/executions/:id/attempts` (with the limits), `GET /api/executions/:id/fixtures`, and `POST /api/executions/:id/retry`, which is Origin-guarded. Errors: `GENERATION_ATTEMPTS_EXHAUSTED`, `GENERATION_TIMEOUT`, `GENERATION_COST_LIMIT`, `CODE_VERSION_NOT_FOUND`, `CODE_VERSION_IMMUTABLE`, `CODE_VERSION_NOT_FINAL`, `INVALID_CODE_PATH`, `CODE_TOO_LARGE`, `PYTHON_RUNTIME_UNAVAILABLE`, `FIXTURE_GENERATION_FAILED`, and `EXECUTION_NOT_RETRYABLE`.

Tests use `FakeAgentProvider` scripted with tool-call steps and `FakePythonRunner` (`src/execution/testing/`); no generation test starts a real process or reaches the network. `src/__tests__/support/generation-harness.ts` wires the whole stack against a temporary data root. See [Code Generation and Repair](../../docs/features/code-generation-repair.md).

## Verification, the approval gate, the real run, and the review

`src/verification/index.ts` is the only verification module routes and startup import. `createVerificationStack` composes it. Nothing in `src/verification/` or `src/execution/` opens a provider session or builds a prompt; `src/__tests__/verify-execute-review-e2e.test.ts` scans for it.

- **Hand-off.** When a generation run finalizes a version, `GenerationLifecycle` settles `verifying` rather than `completed`. `TaskSessionRegistry.onHandOff` then starts a verification pass. Verification passes and real runs are `PhaseJob`s in the registry: they count against `AUTOMATE_MAX_CONCURRENT_EXECUTIONS` and cancel through the existing `POST /api/executions/:id/abort`. The registry is also each execution's event fan-out, and the WebSocket subscribes there, so events published after the provider session closes still reach an open page.
- **Checks.** `verification-pass.ts` runs eight checks in order: `integrity`, `safeguard`, `contract_entrypoint`, `contract_inputs`, `contract_outputs`, `lint`, `security`, and `tests`. It stops early only when integrity or the safeguard check does not pass, and writes every check it did not run as `skipped`. `@automate/core`'s `decideGate` alone decides whether the run may proceed.
- **Checker environment.** `verify-env.ts` uses the committed checker lock: `ruff` 0.16.9 and `bandit` 1.9.4 in `~/.automate/verify-env/`. They run from that directory with `ruff --isolated` and `bandit -c verify-env/bandit.yaml --ini verify-env/bandit.ini`, so configuration placed beside generated code is not read. This is hygiene, not isolation.
- **Binding.** `runtime-probe.ts` fingerprints the script environment with one `PythonRunner.run` call: Python, the platform, and every package. The uv and checker versions are recorded in the detail but are not part of the fingerprint. A `verification_run` stores that fingerprint and the code digest. `UNIQUE(code_version_id, runtime_fingerprint)` makes an unchanged pair reuse its verdict.
- **Gate.** `run-intent-service.ts` builds what the gate shows from stored rows only, including the assumptions behind the run and a note when a source of them is missing. `approval-service.ts` rejects a stale intent digest, returns the run to `verifying` when the runtime moved, and requires acknowledged warnings. It records the approval and the state change in one transaction.
- **Run.** `src/execution/script-run-service.ts` stages verified copies of the uploads (`input-stager.ts`, the one module allowed to read an upload's bytes) into `runs/{executionId}/input/`. It recomputes the code digest, re-probes the runtime, and inserts the run row only through `ScriptRunRepository.openGated`, which compares both against the approval, before anything is spawned. Exit 0 with a valid `manifest.json` and every declared file present settles `awaiting_review`. Captured `stdout`/`stderr` is kept head and tail in `script_run` and never logged. The script's copy of the file guards against a buggy script only; generated code can still reach other files on this computer.
- **Evidence.** `src/evidence/` counts the rows and columns of a successful run's CSV and Excel outputs before the run moves to `awaiting_review` (FEAT-117). `TableMeasurer` streams the files with the ingestion readers. `EvidenceService` stores one `result_evidence` row per script run, and any failure becomes a status with a reason: it never changes the run's outcome. Its one log line holds ids, status, reason, output count, and duration, never a name or a row count.
- **Review.** `review-service.ts` accepts (`completed`) or rejects (`rejected`, the feedback stored, and a new `trigger = 'feedback'` execution seeded through `GenerationService.retry`).
- **Restart.** `awaiting_approval` and `awaiting_review` survive a restart. `pending`, `generating`, `verifying`, `executing`, and `waiting` are marked interrupted, and their running child rows are settled `aborted` first.

Limits, all provisional against open D14: `AUTOMATE_VERIFICATION_TIMEOUT_MS` (default `300000`), `AUTOMATE_LINT_TIMEOUT_MS` (`60000`), `AUTOMATE_SECURITY_TIMEOUT_MS` (`120000`), `AUTOMATE_SCRIPT_RUN_TIMEOUT_MS` (`900000`), `AUTOMATE_MAX_RUN_OUTPUT_BYTES` (`1048576`), and `AUTOMATE_MAX_REVIEW_FEEDBACK_CHARS` (`2000`). The test re-run reuses `AUTOMATE_TEST_RUN_TIMEOUT_MS`.

Data root additions: `verify-env/` (the checker project) and `runs/{executionId}/` with `input/`, `output/`, and `verify/`. Run directories live for the task's life and are removed by whole-task deletion or the startup orphan sweep.

Endpoints: `GET /api/executions/:id/verification`, `POST /api/executions/:id/verify`, `GET /api/executions/:id/intent`, `POST /api/executions/:id/approval`, `GET /api/executions/:id/run`, and `POST /api/executions/:id/review`. The three POSTs are Origin-guarded, like `abort`. No response contains an absolute path. Errors: `VERIFICATION_NOT_FOUND`, `VERIFICATION_BLOCKED`, `SAFEGUARD_BLOCKED`, `EXECUTION_NOT_APPROVED`, `APPROVAL_INTENT_MISMATCH`, `APPROVAL_STALE`, `RUN_NOT_FOUND`, `CHECKER_UNAVAILABLE`, `REVIEW_NOT_PENDING`, and `INPUT_COPY_MISMATCH`. A failed real run settles with `SCRIPT_FAILED`, `SCRIPT_LIMIT_EXCEEDED`, `RUN_MANIFEST_MISSING`, `RUN_OUTPUT_MISSING`, or a start failure: the typed cause, or `RUN_START_FAILED` when there is none.

Migration `20260925161513_equal_synch` rebuilds `execution` and `conversation_event`. `migrateDatabase` turns foreign keys off before drizzle opens its transaction: inside a transaction the pragma is ignored, and `DROP TABLE execution` would cascade-delete every child row. The migration ends with a `foreign_key_check` guard that rolls it back on any orphan. Tests use `FakeRuntimeProbe` and `FakeCheckerEnvironment` (`src/verification/testing/`) and `src/__tests__/support/verification-harness.ts`. See [Verification and the Execution Gate](../../docs/features/verification-execution-gate.md).

## The safeguard check in front of generated code

`src/safeguard/` reads generated Python before it starts (FEAT-118). `SafeguardedPythonRunner` implements the three-method `PythonRunner` seam and wraps `UvPythonRunner`. `src/index.ts` builds the inner runner in that one place and hands only the wrapper to the generation and verification stacks, so no path can start generated code without the check. `execution-invariants.test.ts` asserts it. **The check is not a boundary:** it lowers the chance of an accident, and code that gets past it runs with this server's access.

- `run` has every `.py` and `.pyw` file under the working directory read, and calls the inner runner only when none breaks a rule. `RememberingSafeguard` keeps each clean answer by digest and `ACCESS_RULES_VERSION`, so files that did not change are read once. Otherwise it throws `SafeguardBlockedError` (`SAFEGUARD_BLOCKED`). The only code let through unread is the application's own `PROBE_SCRIPT`, matched exactly.
- `SafeguardChecker` runs `runtime/launcher/automate_safeguard.py` with `python -I` from the script environment. Input arrives on standard input as `{"files": [{"path", "content"}]}`. Output is `{"findings": [...], "access": [...], "overflow": n}`. A finding has `path`, `line`, `column`, `rule`, and `name`, and there are at most 200. `name` comes from the script's own tables, never from the code it read. An `access` entry names a website, folder, or program as the code writes it, and what the code does with it. The person sees it at the approval.
- It fails closed. A missing `uv`, a timeout (30 s), a non-zero exit, cut-off output, or an answer that does not match the schema throws `CHECKER_UNAVAILABLE`.
- The rules are `network_access`, `other_program`, `native_code`, `runtime_code`, `outside_path`, `hidden_route`, `protected_place`, and `unreadable_code`. Their wording lives in `packages/core/src/verification/safeguard.ts`, their matching tables in the `safeguard_*.py` files beside the checker, and a test keeps the names equal. After a change to a rule, raise `ACCESS_RULES_VERSION`: every saved task is then checked and approved once more. See [the rule table and known gaps](../../docs/features/verification-execution-gate.md#what-auto-mate-refuses-to-start).
- Each check writes one log line with the execution id, stage (`tests`, `script`, or `verification`), outcome, file count, duration, and a count per rule. Code, file names, matched text, sites, folders, and programs are never logged.
- `runtime/support/automate_test_limits.py` is a pytest plugin that switches the network, other programs, and other folders off for every test run. It is never loaded for an approved script, and it is not a boundary.
- `src/reuse/approved-start.ts` starts saved code without checks when `template_approval` covers its digest, the fresh runtime fingerprint, and the rules version.

Tests use `FakeSafeguard` (`src/safeguard/testing/`). The files in `src/__tests__/fixtures/access/` hold tricks that must be refused or shown, and ordinary scripts that must not be refused; `live-safeguard.test.ts` runs them on the real interpreter. `live-runtime-test-limits.test.ts` does the same for the limits on tests.

## Locked Python runtime

`packages/server/runtime/script-env/` and `runtime/verify-env/` commit `pyproject.toml`, `uv.lock`, and `.python-version`. `pnpm runtime:lock` is the maintainer command that regenerates both locks after a deliberate policy change. The app copies them under `env/` and `verify-env/` in the data root, installs CPython 3.14.6 through uv if needed, and runs `uv sync --locked`. It never resolves these two locks again on a user's machine; only [added libraries](#added-libraries) are resolved there. `env/automate_launch.py` is the copied, digest-checked launcher. Both environments have a `.venv/` managed by uv. The first preparation downloads the interpreter and wheels; the duration depends on the connection and host. A ready row means the committed files were copied, the interpreter and packages were checked, and the launcher's digest was stored.

`runtime/support/` holds the map helper, copied with its outline to `env/support/`. `UvPythonRunner` sets `PYTHONPATH` to that folder and drops any value from the server's own environment. Generated code draws a map with:

```python
from automate_map import write_point_map

result = write_point_map(frame, lat="latitude", lon="longitude", path=out / "map.html",
                         color="severity", label="road", title="Waiting reports")
```

- `frame` is a pandas DataFrame, and the other arguments name its columns. `color`, `label`, and `title` are optional.
- It returns `MapResult(rows, usable, skipped, drawn)`. At most 8,000 points are drawn, taken evenly through the rows.
- It raises `ValueError` when a named column is missing or duplicated, or when no row has a usable location. An empty frame writes a page that says there is nothing to show.
- Text, and numbers with up to 12 different values, are colored as at most 8 groups, the last being "Other". Other numbers use a color scale.
- All text from the file is escaped and shortened. The page holds the Plotly library and loads nothing.

See [Maintaining the Python runtime](../../docs/runtime-maintenance.md#the-map-helper-and-its-outline) to change the helper or rebuild the outline.

The fixed script set is `pandas`, `openpyxl`, `xlsxwriter`, `plotly`, `matplotlib`, `jinja2`, `python-dateutil`, `requests`, `beautifulsoup4`, `lxml`, `pytest`; the checker set is `ruff`, `bandit`. The exact versions are in `src/execution/dependency-policy.ts` and the committed locks. The interpreter is pinned to 3.14.6 because uv 0.11.32 can provision it on the supported hosts; Python.org's newer 3.14.7 had no uv-managed Windows download at implementation time.

`GET /api/runtime` reports both environments, their status, packages, short lock digest, preparation time, and platform capability sentences. `POST /api/runtime/prepare` accepts `{ "kind": "script" }` or `{ "kind": "verify" }`; it is Origin-guarded and shares in-flight preparation. Neither response includes an absolute path. New runtime errors are `RUNTIME_NOT_PREPARED`, `RUNTIME_PREPARE_FAILED`, `RUNTIME_LOCK_MISMATCH`, `LAUNCHER_INTEGRITY`, `SCRIPT_LIMIT_EXCEEDED`, and `NON_PYTHON_ENTRYPOINT`. A lock mismatch is a build problem for the maintainer, not a setting on the user's computer.

These nine controls are **provisional against open D14**. Set them before starting the server:

| Variable | Default | Effect |
| --- | ---: | --- |
| `AUTOMATE_RUNTIME_PREPARE_ON_STARTUP` | `true` | Start non-fatal preparation after the HTTP listener binds. |
| `AUTOMATE_SCRIPT_RUN_TIMEOUT_MS` | `900000` | Kill a real run after 15 minutes on every platform. |
| `AUTOMATE_SCRIPT_MEMORY_LIMIT_BYTES` | `4294967296` | Set a 4 GiB `RLIMIT_AS` on Linux; `0` disables it. No memory cap is enforced on Windows or macOS. |
| `AUTOMATE_SCRIPT_MAX_OUTPUT_FILE_BYTES` | `536870912` | Stop a file write past 512 MiB; POSIX also sets `RLIMIT_FSIZE`. `0` disables it. |
| `AUTOMATE_SCRIPT_MAX_OUTPUT_TOTAL_BYTES` | `1073741824` | Stop when output files total more than 1 GiB; `0` disables it. |
| `AUTOMATE_SCRIPT_MAX_OUTPUT_FILES` | `200` | Stop when more than 200 files appear; `0` disables it. |
| `AUTOMATE_OUTPUT_WATCH_INTERVAL_MS` | `2000` | Milliseconds between output scans. |
| `AUTOMATE_MAX_EVIDENCE_ROWS` | `1000000` | Rows counted across one run's outputs before counts become a minimum. |
| `AUTOMATE_EVIDENCE_TIMEOUT_MS` | `30000` | Stop counting one run's outputs after 30 seconds; the run itself is unaffected. |
| `AUTOMATE_RUNTIME_PREPARE_TIMEOUT_MS` | `1800000` | Stop a package sync after 30 minutes. |
| `AUTOMATE_PYTHON_INSTALL_TIMEOUT_MS` | `600000` | Stop an interpreter download after 10 minutes. |

`--locked`, `--no-sync`, `PYTHONSAFEPATH`, and the pinned interpreter prevent dependency drift and accidental launcher substitution. They are not a network restriction or sandbox. On Linux, `RLIMIT_AS` is a real memory cap with equal soft and hard values that an unprivileged script cannot lift; Windows and macOS enforce no memory cap. Generated code remains unconfined and can read any file the application can. This version is for invited people who follow [the pilot rules](../../docs/features/verification-execution-gate.md#who-may-use-this-version). Run `AUTOMATE_LIVE_PYTHON=1 pnpm --filter @automate/server test live-runtime live-safeguard` on Windows, macOS, and Linux after changing the runtime.

## Added libraries

`src/libraries/` checks a library that the AI asked for and builds an environment for it, without an AI.

- `request_library` (`src/generation/`) decides what to ask. Names in core's `POPULAR_LIBRARIES`, and libraries allowed before from the same origin, are added without a question.
- `LibraryService` fails closed: `LIBRARY_REFUSED` for a library that does not pass, and `LIBRARY_CHECK_UNAVAILABLE` when PyPI, OSV, or uv does not answer. A reported library stops a saved task with `LIBRARY_REPORTED`.
- Only names and versions leave the computer. Logs hold them too, and never the text of a service's reply.
- `GET /api/libraries` lists what the person allowed. `DELETE /api/libraries/:name` forgets one.
- The checks do not read a library's code and do not isolate it.

See [Runtime maintenance](../../docs/runtime-maintenance.md#added-libraries) for how it is kept up.

## Results, outputs, and downloads

When a run settles, `ArtifactRegistrar` moves every file in `runs/{executionId}/output/` — declared in `manifest.json` or not — into `artifacts/{taskId}/{artifactId}{ext}`, streams it once for its SHA-256 and size, scans CSV and XLSX for formula-like cells (counts only), and inserts every `artifact` row in one transaction. The model's file name is a display label and never part of a path. A file with a disallowed extension, a symlink, a failed move, or one past the per-run cap is counted in `script_run.unregistered_output_count` and logged, never fatal. Registration never changes where the execution lands, and one `artifacts_registered` event carries the counts.

`artifact-bytes.ts` is the only code that writes artifact bytes to a response. Both byte routes set `Content-Type` from the stored row, `ARTIFACT_CSP`, `Connection-Allowlist: ()` (which Chrome and Edge obey and other browsers ignore), `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: same-origin`, `Cache-Control: private, max-age=0, must-revalidate`, and the SHA-256 as `ETag`, on every branch including `304`, `416`, and error envelopes. There is no `express.static` or `sendFile`. Tables are paged on the server with FEAT-104's streaming readers. A search is matched against each cell's full text, and a sort reads the file twice, holding one cell for each row and then only the page (`sorted-rows.ts`); the archive is a store-only ZIP written in one pass with `node:zlib`'s `crc32`, refusing past 4 GiB (no Zip64).

Endpoints for one run or one output, all read-only `GET`s: `GET /api/executions/:id/artifacts` (deliberately unpaginated: at most 200 entries), `GET /api/artifacts/:id`, `GET /api/artifacts/:id/content`, `GET /api/artifacts/:id/download`, `GET /api/artifacts/:id/rows?offset=&limit=&sheet=&search=&sort=&direction=`, `GET /api/artifacts/:id/preview`, and `GET /api/executions/:id/artifacts/archive`. `GET /api/artifacts` lists every task's outputs with search and filters, and `PUT /api/artifacts/:id/favorite` sets `artifact.favorite` behind the origin guard (FEAT-120); both log counts and flags, never the search text or a name. See [Results library](../../docs/features/results-library.md). No response contains a location on disk. Errors: `ARTIFACT_NOT_FOUND`, `ARTIFACT_FILE_MISSING`, `ARTIFACT_NOT_PREVIEWABLE`, `ARTIFACT_TOO_LARGE_TO_PREVIEW`, `ARTIFACT_NOT_TABULAR`, `ARTIFACT_REGISTRATION_FAILED`, and `ARCHIVE_TOO_LARGE`.

Retention is the life of the task: FEAT-110's `TaskDeletionService` (`DELETE /api/tasks/:taskId`) removes the task's rows by cascade, then its `artifacts/` folder with the other task-owned trees, and `ArtifactSweeper` removes artifact folders with no task row at startup. There is no age-based purge and no per-artifact delete, and a favorite is deleted with its task.

These six limits are **provisional against open D14**:

| Variable | Default | Effect |
| --- | ---: | --- |
| `AUTOMATE_MAX_ARTIFACTS_PER_RUN` | `200` | Files registered per run; the rest are counted as not kept. |
| `AUTOMATE_MAX_ARTIFACT_PREVIEW_BYTES` | `5242880` | Largest head the text preview returns. |
| `AUTOMATE_MAX_TABLE_PAGE_ROWS` | `500` | Largest table page a client may ask for; may be lowered, not raised. |
| `AUTOMATE_MAX_TABLE_SCAN_ROWS` | `50000` | Rows one table request reads before reporting the cap. |
| `AUTOMATE_FORMULA_SCAN_ROWS` | `5000` | Rows the registrar scans for formula-like cells. |
| `AUTOMATE_MAX_ARCHIVE_BYTES` | `1073741824` | Largest "Download all" archive; never above 4 GiB. |

The preview's containment is about the browser. The Python that wrote a report ran unisolated with this application's access, and nothing here changes that. `AUTOMATE_LIVE_BROWSER=1 pnpm --filter @automate/server test live-frame-containment` shows hostile reports in real browsers and checks that nothing reaches a listener; `E2E_BROWSER_CHANNEL=chrome` uses an installed browser for the Chromium part. `AUTOMATE_LIVE_ZIP=1 pnpm --filter @automate/server test zip-writer` additionally checks archives with the system `unzip -t`.
