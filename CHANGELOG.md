# Changelog

## Unreleased — FEAT-123 Checked code and approved access

- **See what the code will use before you run it.** The approval lists each website, other folder, and other program under **What it will use**, with the AI's reason. Auto-Mate reads this from the code with fixed rules, on your computer. See [What the code will use](docs/features/verification-execution-gate.md#what-the-code-will-use).
- **Fewer refusals.** Code that uses a website, another folder, or another program is no longer refused when it names them plainly. The rules refuse what is hidden, such as an address built from a file's contents, and places that are never allowed, such as Auto-Mate's own data, this computer's own web addresses, and password stores. Two rules are new: `hidden_route` and `protected_place`.
- **Ask for another way** cancels the run and starts your next request with a sentence such as "Do this without using api.example.com."
- **When the AI can't write code that passes the checks**, the page lists each place and what to change, and offers **Try another AI model**. None of the code runs.
- **Saved tasks start at once.** Code you already approved is not checked or asked about again. It is checked once more when Python, a library, or the rules change. Tasks saved before this version are checked and approved once first. See [Save and rerun](docs/features/save-and-rerun.md).
- **Tests can't use the network, other programs, or other folders.** This limit is for tests only, and does not apply to a run you approve.
- The AI is told about a problem as soon as it writes a file, which uses no attempt. Unchanged code is read once.
- **The AI can ask for other libraries.** Auto-Mate checks each one for known problems, origin, age, and safe installation. Widely known libraries are then added without a question; for any other you choose **Add it** or **Don't add it**, once. The approval names them, and **Settings → Libraries you've added** lists what you allowed. See [Adding a library](docs/features/code-generation-repair.md#adding-a-library).
- **Saved tasks keep their added libraries.** They are looked up once a day while Auto-Mate is open. A task does not start once one of its libraries is reported as malicious. See [Saved tasks that use added libraries](docs/features/save-and-rerun.md#saved-tasks-that-use-added-libraries).
- For these checks, library names and versions are sent to PyPI and OSV, and nothing else.
- New included libraries: requests 2.34.2, beautifulsoup4 4.15.0, and lxml 6.2.1. Pillow, which matplotlib uses, moves to 13.0.0. The first start after the update downloads them.
- Updating `uv` or a checker no longer causes saved code to be checked again.
- A run you cancel at the approval now says "You cancelled this run." instead of "I couldn't write working code for this."
- New routes `GET /api/libraries` and `DELETE /api/libraries/:name`, and the errors `LIBRARY_REFUSED`, `LIBRARY_CHECK_UNAVAILABLE`, and `LIBRARY_REPORTED`.
- Five migrations add three tables, eight columns, and one event kind, and rebuild `execution_approval`.
- The notice about what runs on your computer now names added libraries, and says that Auto-Mate can't see inside them. The documentation no longer says that a restricted runner must come first.
- None of this isolates generated code. A program that gets past the check has your own access.

## Unreleased — FEAT-125 Mini apps

- **Ask for a small tool** in a task without a file, such as a calculator, checklist, tracker, quiz, or game. Try it, keep it, and open it again from **Apps**. See [Mini apps](docs/features/mini-apps.md).
- **An app keeps what you enter** in Chrome and Edge 159 or newer. In other browsers it works without saving, and the page says so.
- **Ask for a change** makes a new version. You try it on a copy of your data. The app's current file is sent to your AI service, which the page says first. What you saved is never sent.
- Go back to an earlier version, export or clear the data, pin up to 12 apps to Home, or delete an app. An app stays when you delete the task that made it.
- An app opens in the same frame as reports. It protects the browser page, not your computer.
- A task without a file now has the same limits for attempts, time, and cost as code generation.
- After you reject a result, the page shows the new run right away.
- New routes under `/api/apps` and `/api/executions/:id/app`, and eight `MINI_APP_*` error codes. Two migrations add five tables.
- `pnpm test:browser` tries hostile apps in Chrome and Edge. CI runs it.

## Unreleased — FEAT-124 Richer viewing

- **Every result opens on a page of its own**, full size, from **Open** on a run or its title in Results. See [A file on its own page](docs/features/results-outputs-downloads.md#a-file-on-its-own-page).
- **Tables can be searched and sorted, and a workbook's sheets switched.** Search and sorting cover the first 50,000 rows and say so when a file has more. Numbers align right. See [Tables](docs/features/results-outputs-downloads.md#tables).
- **Files you attached open in the same table**, from the task's input files. Nothing is sent to the AI.
- **PDFs show in the app**, page by page, in every browser.
- **Security: a report shown in the app could send data to another site** by moving its frame there, or by WebRTC. In Chrome and Edge nothing gets out now. In other browsers a frame can no longer move to another site, but less is blocked; the text above each report says so. The Python script that makes a report still runs with the app's own access.
- **Charts with more than 1,000 points show** instead of *WebGL is not supported by your browser*. A chart draws at most 10,000 points and says when it is a sample. Charts from older saved tasks are not changed.
- New: `GET /api/uploads/:id/rows`, `sheet`, `search`, `sort`, and `direction` on `GET /api/artifacts/:id/rows`, and the error `UPLOAD_FILE_MISSING`.
- New dependency: `pdfjs-dist` 6.5.438 (Apache-2.0). Playwright 1.66.1 is used by a new test that tries the preview frame in real browsers.

## Unreleased — FEAT-122 Offline maps

- **Maps.** Ask for a map, and a file with latitude and longitude columns becomes points over an outline of coastlines, borders, and larger towns, colored by the column you name. It needs no internet connection, in the app or after download. See [Maps](docs/features/results-outputs-downloads.md#maps).
- A map draws up to 8,000 points. It says how many rows it shows when there are more, and how many were left out because they have no usable location.
- Before you approve a file, **Things to know** says what the map will show, or that there will be no map because the file has no coordinates. Auto-Mate does not look up addresses or place names.
- The pothole sample now asks for a map colored by severity. Its invented points were moved 0.1° east, because some were in the sea.
- The Python environment gains a map helper and its outline data. An existing environment is repaired on next use, without a download. The change gives the environment a new fingerprint, so code verified earlier is checked again before it runs.
- `GET /api/disclosure/preview` also returns `hasCoordinates`.
- `pnpm basemap:build` rebuilds the outline from Natural Earth 5.1.2, which is public domain.

## Unreleased — FEAT-121 Easier saved tasks

- **Edit** on a saved task's page changes its name, its description, and the time by hand. What you originally asked is kept, and it is still what a repair sends. See [Rename, describe, and go back](docs/features/save-and-rerun.md#rename-describe-and-go-back).
- **Use this revision again** brings back an earlier revision. It adds a copy as the newest revision and removes nothing.
- **Settings.** When a request states a value you may want to change, such as "older than 6 months", the script can offer it as a setting. Change it under **Settings for this run** when you run the saved task with another file. Nothing is sent to the AI. The approval panel and the run record show the value used, and **Run again exactly** repeats it. Tasks saved earlier have no settings and work as before. See [Settings you can change](docs/features/save-and-rerun.md#settings-you-can-change).
- When a repaired version loses a setting, the save dialog names it.
- The as-of date on the run page is in a fold, **As of today**.
- The saved task's page starts with **Run with another file**. Revisions, runs, and details open on request.
- New routes: `PATCH /api/templates/:id` and `POST /api/templates/:id/revisions/:revisionId/restore`. `POST /api/templates/:id/runs` accepts `settings`.
- `pnpm test:e2e` also covers saving a task and running it again with a changed setting.
- Two migrations: five empty columns, and a trigger that keeps a revision's settings unchanged.

## Unreleased — FEAT-120 Results library

- **Results** lists the files of every task, newest first. Open, download, or go to the run that made a file. See [Results library](docs/features/results-library.md).
- Search by title, filename, description, or task name, and filter by kind, favorites, and the days a file was made. The page address keeps the search and filters.
- **A star marks a file as a favorite**, on Results and on the run page. A favorite is still deleted with its task, so the delete dialog now names each one.
- New routes: `GET /api/artifacts` and `PUT /api/artifacts/:id/favorite`.
- One migration adds `favorite` to outputs.

## Unreleased — FEAT-119 Home page

- **Auto-Mate opens on Home.** It lists what waits for you, saved tasks to run again, and recent results, at most three of each, and says when a task is running. See [Home](docs/features/home-page.md).
- **New task moved to `/new`.** A bookmark of `/` now opens Home.
- One sentence on Home counts the tasks you completed, the saved tasks you ran again, and the files made, from the tasks still on this computer.
- Saving a task asks, optionally, how long it takes by hand. Home adds up your own estimates for the reruns you accepted, and says nothing about time without one.
- New navigation: a bar at the top on a wide screen, and at the bottom on a phone.
- The theme button is now **Settings → Appearance**, with **Match this computer**, **Light**, and **Dark**. The server is mentioned only when it has a problem, and the database version is under **Settings → Show technical details**.
- One migration adds `manual_minutes` to saved tasks.

## Unreleased — FEAT-117 Results a person can judge

- The approval screen asks **Run this on your file?** and answers three questions: what it will read, what it will make, and what was assumed. Each assumption says who made it: you, Auto-Mate, the AI, or an earlier run. Warnings are in plain words. Fingerprints and the runtime line are under **Show technical details**. An approval page left open during the update has to be reloaded.
- **A result shows what changed.** Auto-Mate counts the rows and columns of each CSV and Excel output and shows them beside your file's, for example **1,204 → 1,180 rows**, with the columns that were added or are missing. A table without rows is pointed out. The counts cannot tell whether the rows are the ones you wanted. See [What Auto-Mate counted](docs/features/verification-execution-gate.md#what-auto-mate-counted).
- **What the script says it did** shows the script's own account of the rows it dropped, filled, or changed. Auto-Mate has not checked it, and says so.
- Two new limits, `AUTOMATE_MAX_EVIDENCE_ROWS` (1,000,000) and `AUTOMATE_EVIDENCE_TIMEOUT_MS` (30,000), bound the counting. Reaching one never fails a run.
- The run page has one line for where the run is, one panel for what needs you, the result, and one fold, **More about this run**, with everything else. Output files are rows with **Open** and **Download**.
- A default you change in the disclosure review is now used and recorded. Before, the change was lost.
- A task without a file says **Working on an answer**, never **Writing code**, and New task says what is possible without one. The AI is told not to paste programs for you to save.
- A saved task also keeps what the AI said it assumed.
- The path from New task to a downloaded result works on a screen 360 pixels wide. A wide table scrolls in its own area, which the keyboard can reach.
- `pnpm test:e2e` also covers a task from its file to a judged and downloaded result.
- Three migrations: `assumptions` on code versions and saved-task revisions, a trigger that keeps them unchanged, and the table `result_evidence`.

## Unreleased — FEAT-116 Guided first run

- A new installation opens a three-step setup: connect an AI service, see what is sent and what runs on your computer, and finish a sample task. It continues where you stopped, can be skipped, and opens again from **Settings**. See [Guided first run](docs/features/guided-first-run.md).
- **You can now sign in from the app**, with a key or, where Pi offers it, with your account. A key is checked first and is not saved when the service refuses it, unless you choose **Save anyway**. It is stored on this computer in `~/.automate/pi/auth.json` and is never shown again. A script Auto-Mate runs could read that file.
- If you already use Pi, **Use my Pi sign-in** connects without typing anything, and leaves your Pi sign-in as it is. A key in the environment is picked up at the first start.
- Settings says which service and sign-in are in use and switches, replaces, or removes them. Service names, sign-in methods, and models come from Pi; there is no built-in default service or model any more.
- A connection check and a failed run say what went wrong in the same plain words. New codes: `AGENT_SIGN_IN_EXPIRED` and `AGENT_REQUEST_REFUSED`. `AGENT_PROVIDER_UNAVAILABLE` now only means that the service could not be reached, was busy, or failed.
- **New task**, the disclosure review, **Run again**, and AI repair say when no AI service is connected before you write a request. Saved tasks still run without one.
- **Ideas for this file** offers requests made from the columns of an attached file, without asking the AI.
- A secret that a service repeats in an error is now removed before Pi writes its raw session log.
- Added `pnpm test:e2e`, a browser test of the first-run journey with a scripted AI service.

## Unreleased — FEAT-118 Safeguards for unrestricted runs

- Auto-Mate reads generated code before every start and refuses to start it when it uses the network, starts another program, loads native code, builds code while running, or names a place outside the run's own folders. This covers the agent's tests, the test re-run, the approved script, and every rerun of a saved task. The check lowers the chance of an accident; it is not a security boundary, and its [known gaps](docs/features/verification-execution-gate.md#what-auto-mate-refuses-to-start) are listed.
- A blocked test run is an attempt with the status `blocked`. The agent is told the file, line, rule, and what to do instead, and can repair it.
- The check report has an eighth check, `safeguard`, and a run can end with the new code `SAFEGUARD_BLOCKED`. One migration widens two database constraints.
- **Older saved tasks** that break a rule, for example a test that starts the script as a separate program, are no longer rerun. The run page says the file is not the problem and offers **Repair with AI**.
- **New task** shows what runs on your computer and the four pilot rules until you select **Got it**. **Settings → What runs on your computer** always has them. The approval panel's third caveat is now a short reminder, so an approval page left open during the update has to be reloaded.
- The docs now say who may use this version: a small invited pilot, under [the pilot rules](docs/features/verification-execution-gate.md#who-may-use-this-version).

## Unreleased — FEAT-114 Solid baseline

- Column headings are found in ordinary tables: all-text tables, and tables with blank or repeated headings. When the reading is unsure, the review asks whether the row holds data or headings.
- A column without a heading stays without one in the file description and the synthetic test data, so a script sees the same column names in its tests as in the real file. The file panel says **(no heading in the file)**.
- Numbers written with a comma (`3,50`) are reported in the file panel and under **Things to know** in the review. They stay text, and the AI is told to convert them explicitly.
- Saved tasks keep working when a column is now named differently, and when a remembered answer was stored by its label.
- A failed run says which kind of failure it was: `SCRIPT_FAILED`, `RUN_START_FAILED` or the typed cause, `RUN_MANIFEST_MISSING`, `RUN_OUTPUT_MISSING`, or `SCRIPT_LIMIT_EXCEEDED`. The unused code `VERIFICATION_STALE` is gone.
- **macOS:** an approved script can now run. The launcher tried to set a memory limit that macOS refuses, so every script stopped before it started. No memory limit is enforced on macOS, and Settings now says so.
- Moved to Pi coding agent 1.12.0. Background cache requests are off, providers without a chat model are not listed, and a stored key that cannot be used is shown as unavailable. The Azure provider is now named `azure`; see [After upgrading](docs/features/provider-configuration.md#after-upgrading-from-an-earlier-auto-mate).
- Removed every critical dependency advisory: `vite` 8.4.6, `concurrently` 10.1.0, and `cross-spawn` 7.1.2.
- Added a CI workflow for pull requests on Windows, macOS, and Linux, and a dependency audit that blocks critical advisories. The live Python workflow also proves the code checkers ignore configuration left by generated code. First green runs on all three systems: [CI](https://github.com/abranjith/auto-mate/actions/runs/52861133832), [live Python](https://github.com/abranjith/auto-mate/actions/runs/52861133828).
- **Existing Windows clones:** text files now use LF line endings everywhere. Refresh the clone once, as described in [Line endings](docs/quickstart.md#line-endings).

## Unreleased — FEAT-113 Run page lineage and result first

- Replaced the flat task run list with an oldest-first lineage rail that quotes retry guidance and links saved-task origins and saved revisions.
- Moved outputs and final text answers above the run record and conversation. The run header shows duration and one cost total.
- Added a browser-remembered technical-details switch and collapsed finished transcripts below the result.
- Consolidated failed-run wording and retry into one outcome panel, with technical codes hidden until requested.

## Unreleased — FEAT-112 Typed answers and follow-up questions

- Agent questions now accept a choice or a typed answer. Answered questions show choice labels or quoted own-words text.
- Unclear own-words answers can prompt a short follow-up in the same run. One follow-up per parent and two levels per original question are allowed without spending the three-original-question cap.
- Follow-ups appear with their parent context in transcripts and counts in run records. Later runs and saved-task notes carry readable answers forward.
- Shared plain-English question rules apply to both text-only and file runs.

## Unreleased — FEAT-111 Save and rerun

- Added **Save this task** for accepted runs and a Saved tasks library with immutable code revisions, input contracts, runtime fingerprints, recorded decisions, and as-of dates. Saved tasks outlive their source tasks and can be deleted independently.
- Added file-slot compatibility checks and a second-run path that materializes the saved code, verifies it against new synthetic fixtures, and waits for approval without opening an AI provider session or recording a transmission. Compatibility checks structure, not the meaning of values; generated code still runs with this application's access.
- Added repair with explicit mappings and a fresh disclosure review. The AI receives the person's repair instructions and approved description of the new file, not the saved code. An accepted repair can be promoted as a new revision.
- Added historical replay of the same code, input bindings, and as-of date, including after saved-task deletion. Replay uses the current locked Python runtime, which may have changed.
- Added saved-task provenance to History and run pages, eleven saved-task API routes, transaction-safe preflight choice persistence, as-of environment variables for Python, and migration triggers that prevent application updates to accepted revisions.

## Unreleased — FEAT-110 Execution history

- Replaced the History placeholder with a searchable, paged task list, a **Needs you** strip, a run timeline, stable run URLs, prior outputs, and a provenance record that opens the existing feature views.
- Added **Run again** for the latest finished run, including renewed disclosure review when recipient consent is stale, and refused a retry when the task already has an open run.
- Added whole-task deletion through the UI and API. Rows are deleted first, then uploads, artifacts, copied inputs and run workspaces, scripts, and raw provider session logs; startup cleanup removes leftover orphan trees. Task-owned records live until deletion, without age purges.
- Defined restart outcomes for every open status: five in-memory phases, including `waiting`, interrupt with phase-specific messages; approval and review gates survive. Graceful shutdown is shown separately from cancellation.
- Added four History API routes, the task counts field, the `execution_parked` index update, the history integration suite, and `/api` `nosniff` response headers. Browser same-origin policy and absent CORS headers limit other web pages; this preview has no local account access control. A test sweeps every registered `/api` route, including error and 404 responses, for CORS allow headers and `nosniff`.
- Fixed restart reconciliation, the parked-run lookup, and the **Needs you** list scanning the whole `execution` table: their status lists were bound as parameters, which SQLite cannot match to a partial index. They now use the `execution_active` and `execution_parked` indexes, and `EXPLAIN QUERY PLAN` tests hold them to it.
- The run record now counts questions by where each answer came from (you, an earlier run, or the proposed default), shows whether the code's own tests passed and whether warnings were acknowledged, and puts an interrupted run's explanation and **Run again** first. Deleting a task now also clears its cached transcripts and input list in the browser.
- Removed `TaskRepository.delete` and its file-sweep hooks; whole-task deletion has one path, `TaskDeletionService`.

## Unreleased — FEAT-109 Results, outputs, and downloads

- Output files are now registered when a run settles: each file the script wrote, declared or not, is moved into `artifacts/{taskId}/{artifactId}{ext}`, fingerprinted with SHA-256, typed from a fixed nine-type policy, and recorded. Undeclared files are kept and marked; files that cannot be kept (a disallowed extension such as `.svg`, or more than 200 files) are counted and shown. A failed run still keeps what it wrote.
- All nine output types render in the app: CSV and Excel as server-paged tables, images, Markdown with raw HTML disabled, text and JSON heads, and HTML, Plotly, and PDF in a preview frame shown only after **Show preview**. The frame grants scripts and nothing else, and the bytes carry a deny-by-default Content-Security-Policy with no network destination. That protects the browser only: the script that wrote the report ran unisolated with this application's access.
- Every output downloads, and **Download all** streams a store-only ZIP. Download names are sanitized; ZIP entries cannot extract outside their folder.
- Formula-like cells in generated CSV and Excel files are counted and reported, not rewritten.
- A run with nothing, or less than promised, to show now explains what happened with next steps that are real controls: retry with more detail, ask for less, download what was produced, see the transcript, or prepare Python.
- The code contract now requires self-contained outputs (Plotly inlined, images as `data:` URIs), allowed extensions only, and never `.svg`.
- Added the `artifact` and `conversation_event_kind` tables and two `script_run` counters in migration `0007`. `conversation_event.kind` is now a foreign key to the lookup table, so new event kinds no longer rebuild the transcript table. Added seven endpoints, the `artifacts_registered` event, seven error codes, and six provisional limits.
- Outputs live for the life of the task: deleting a task removes its rows and files together, a startup sweep removes orphaned artifact folders, and nothing is purged by age.

## Unreleased — FEAT-108 Locked Python runtime execution

- Added committed script and checker `uv.lock` manifests, exact CPython 3.14.6 provisioning, persisted runtime readiness, background preparation, runtime status and prepare endpoints, and a Settings status panel. Script packages: pandas 3.0.6, openpyxl 3.1.5, xlsxwriter 3.2.9, plotly 7.1.0, matplotlib 3.11.2, jinja2 3.1.6, python-dateutil 2.9.0.post0, pytest 9.1.1. Checkers: ruff 0.16.9 and bandit 1.9.4.
- Replaced the minimal runner with locked execution and an app-owned launcher. Added process-tree timeout and cancellation, captured-output and produced-output caps on all platforms, plus hard memory and file-size limits on macOS and Linux. Windows has no memory limit. Limit breaches are recorded on script runs and shown in the UI.
- Added a real uv and Python suite gated by `AUTOMATE_LIVE_PYTHON=1`, with a three-platform CI matrix. Locked dependencies prevent drift, not access to files or the network; generated code still runs with this application's access to the computer.

## Unreleased — FEAT-107 Independent verification and execution gate

- A finalized script is now checked by the application itself before it can run, in this order:
  - integrity of the sealed files and the reproducibility of their test data;
  - the entry point, the declared outputs, and the input columns the script needs;
  - `ruff` and `bandit`;
  - the script's tests, re-run by the app against rebuilt synthetic data.

  Failing tests, bandit HIGH/HIGH, ruff error-class rules (including `invalid-syntax`), missing columns, and any check that could not run all block. Everything else is shown as advisory. No model is called.
- Results are bound to the exact code digest and a fingerprint of the runtime (Python, uv, platform, and every package). A changed runtime is checked again, and the gate names what changed.
- Added the approval gate. It shows what will be read and written, the check results, the runtime, and three caveats. It runs only on an explicit **Run it**. The approval binds to the code, the runtime, and the digest of what was shown, and a stale page is refused.
- Added a minimal real-data run behind the existing `PythonRunner` seam, against a verified copy of the file in `runs/{executionId}/input/`. Exit 0 with a valid manifest now parks at **Did this do what you wanted?**. Rejecting stores the feedback and starts a new linked run (`trigger = 'feedback'`).
- New statuses `awaiting_approval`, `awaiting_review`, and `rejected`. Both gates survive a restart and free the concurrency slot. The existing abort covers checking, both gates, and the run.
- Added the `verification_run`, `verification_check`, `verification_finding`, `execution_approval`, and `script_run` tables. Also added six endpoints, four transcript events, eleven error codes, six provisional limits, and the `verify-env/` checker environment (ruff 0.16.8, bandit 1.9.4), run with `--isolated` and an app-owned `-c`/`--ini`.
- Fixed: migrations that rebuild a table with dependents no longer cascade-delete child rows (foreign keys are now off around the migrator). The migration also ends with a foreign-key check.
- Fixed: XLSX synthetic fixtures are now byte-reproducible. They previously embedded the time they were written.
- The copied input, `verify-env`, and `--isolated` are hygiene, not a security boundary. Generated code still runs without isolation and can reach other files on this computer.

## Unreleased — FEAT-106 Code generation and agent repair loop

- For tasks with approved files, the agent now writes a Python script and its own pytest tests, runs them, reads filtered failures, and repairs. It works only through four application-owned tools: `write_script`, `write_test`, `run_tests`, and `finalize_script`. It still has no file, shell, or network tool of its own.
- Tests run against synthetic data built from the approved file description: the approved sample rows plus rows invented from the recorded statistics. The real file is not opened during generation.
- Each attempt is sealed as an immutable code version identified by a SHA-256 over its files. Files are written to disk from the database, never from the agent's arguments.
- Added provisional limits: `AUTOMATE_MAX_GENERATION_ATTEMPTS` (3, counted in the database) and a 10-minute wall clock that pauses while a run waits for an answer. The optional spend cap is off by default. Per-test-run, environment-preparation, fixture-size, and file-size limits are also configurable. A refusal is recorded and shown, never thrown.
- Test output reaches the model only through the default-deny diagnostic filter, as a recorded transmission. If failure details were not approved, the loop stops instead of repairing.
- Added the transcript's attempt cards, test results with a withheld-line count, the synthetic-data note, a progress line, and a "Tell me what I got wrong" retry. The retry starts a new linked run that reuses the approval and earlier answers.
- Added the `code_version`, `code_file`, `generation_attempt`, and `synthetic_fixture` tables and the `execution` retry columns. Added five generation endpoints and eleven error codes.
- Added a minimal `uv`-backed runner behind the `PythonRunner` seam, with process-tree cancellation. It uses a provisional package set (`pandas`, `openpyxl`, `plotly`, `pytest`) pending D05. Generated code still runs without an isolation boundary, and `--no-sync --locked` prevents dependency drift only.

## Unreleased — FEAT-105 Disclosure review and clarification behavior

- Added a blocking review that shows the literal bounded file description, provider, model, required decisions, applied defaults, and an explicit diagnostics scope before any file-derived context can reach a provider.
- Pinned approvals to exact bytes, uploads, provider, model, and scopes; stale or revoked approvals stop before the provider opens. Added append-only context and diagnostic transmission receipts.
- Added a default-deny diagnostic filter, deterministic disclosure rendering, and `assemblePromptContext` as the single prompt-construction chokepoint.
- Added pre-flight ambiguity classification and the `request_clarification` tool with a server-enforced three-question cap, a separate waiting-cap fallback, durable answers, and restart recovery.
- Added the `waiting` execution flow, slot release while a person answers, transcript question cards, cancellation, and expandable disclosure receipts.
- Added the consent, transmission, clarification, and clarification-question tables; preview, consent, receipt, clarification replay, and answer endpoints; four provisional environment limits; and nine stable error codes.

## Unreleased — FEAT-104 CSV/XLSX ingestion and profiling

- Added CSV, TSV, and XLSX attachment to the task composer. Files are chosen or dropped, uploaded with progress, profiled on this computer, and shown in a preview with column types, statistics, 10 sample rows, and plain-English findings. Nothing is transmitted.
- Added the bounded disclosure payload, the only representation of a file the application may ever send. It holds 10 sample rows with cells cut to 200 characters, and frequent values only for columns under 1,000 distinct values. It is capped at 64 KiB, degraded in a fixed, recorded order, and deterministic for a given file.
- Added content-based format, encoding, CSV dialect, and header detection. Type inference marks day/month versus month/day dates as ambiguous rather than guessing. Profiling is single-pass and bounded-memory.
- Added a streaming XLSX reader with inflation and shared-string budgets, merged-cell and formula counting, title-row skipping, and a fix for an unzipper premature-end race that dropped `xl/workbook.xml` from data-descriptor workbooks.
- Added `upload`, `upload_profile`, and `upload_column` tables. A database constraint and the repository both refuse a high-cardinality column that carries values.
- Added `POST /api/uploads`, `GET`/`DELETE /api/uploads/:id`, `GET /api/tasks/:taskId/uploads`, and `uploadIds` on `POST /api/tasks`, which claims files in the task's own transaction.
- Added eight provisional `AUTOMATE_*` ingestion limits, the eleven `UPLOAD_*`, `PARSE_*`, and related error codes, life-of-task file retention, and an orphan sweep for unattached uploads.
- Added dependencies `csv-parse` 7.0.2, `exceljs` 4.4.0, and `busboy` 1.6.0, plus a pnpm override lifting `exceljs`'s transitive `uuid` to 14.0.2 (zero audit advisories).

## Unreleased — FEAT-103 Task description and conversation surface

- Added text-only task creation, persisted task/execution state, and a gap-free ordered conversation transcript.
- Added provider-backed task sessions with assistant-text coalescing, cancellation, a configurable concurrency cap, graceful shutdown, and honest restart interruption recovery.
- Added validated task, execution, replay, and abort REST endpoints plus an Origin/Host-guarded WebSocket snapshot and live tail with heartbeat and backpressure handling.
- Added the React task composer, safe Markdown and tool-event rendering, reconnecting live stream, execution status, cancellation controls, and readable terminal failures.
- Recorded the D09 decision to use an application-owned React conversation surface instead of `@earendil-works/pi-web-ui`.

## Unreleased — FEAT-102 Pi provider interface and configuration

- Added `AgentProvider.open(options)`, an SDK-independent seam whose sessions expose only `run`, `subscribe`, `abort`, and `close`, over a closed five-member event union.
- Added the Pi adapter on `ModelRuntime`, pinned to `@earendil-works/pi-coding-agent@0.87.1`, with built-in tools disabled and no ambient Pi extensions, skills, prompts, themes, or context files.
- Added application-owned agent configuration at `~/.automate/config/agent.json`, a managed credential store under `~/.automate/pi/`, session logs under `~/.automate/agent-sessions/`, and an opt-in to an existing personal Pi credential file that changes the credential path only.
- Added a four-pass boundary sanitizer for every payload crossing outward from the SDK, and typed `AGENT_*` startup errors that never expose key material or host paths.
- Added the agent settings API, the `/settings` page with model selection, credential status, and a live **Test connection**, and `pnpm doctor --agent-smoke`.
- Added lint and test enforcement confining the Pi SDK to `packages/server/src/agent/adapters/pi/`.

## 0.1.0 — FEAT-101 Project bootstrap and application shell

- Added the pinned pnpm/TypeScript workspace with core, server, and web packages.
- Added startup preflight, local SQLite migrations, the health API, and structured error handling.
- Added a React shell with semantic design tokens, theme switching, navigation, and server status.
