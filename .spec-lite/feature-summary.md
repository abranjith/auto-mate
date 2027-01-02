<!-- Maintained by spec-lite | updated by: implement, fix skills -->

# Feature Summary

> Current implemented behavior only. Change history lives in source control.

## Mini apps

**FEAT-125 — Mini Apps** _(updated: 2027-01-01 by implement)_
Source spec: [spec.md](features/FEAT-125-mini_apps/spec.md)

A run without files gets `submit_app`: the AI sends one self-contained HTML file (at most 256 KB, attempts shared with generation), and one that passes the nine-rule text check moves the run `generating → awaiting_review`. The person selects **Try it**; the page checks that it opens, then offers a name and **Keep this app**, or **Something's wrong**, which starts a linked run. An app that failed to open is only fixed or checked again. Kept apps live at `/apps`, `/apps/:id`, and `/apps/:id/open` and outlive their task. **Ask for a change** starts a new task from the current file (one open change for each app, tried on a copy of the data, with a notice of what is sent and to whom), and an accepted change adds a version. An earlier version can be copied forward, up to 12 apps pinned to Home, data exported or cleared, and the app deleted, all without starting it.

An app saves one JSON value (at most 512 KB) with `automate.load()` and `automate.save()` over a private channel, only in Chrome and Edge 159 or newer (`APP_DATA_BROWSERS`); elsewhere it runs without data and the page says so. A save from an older tab is refused. Saved data never enters a prompt, event, or log. `pnpm test:browser` tries hostile apps in both browsers and runs in CI. The server never runs an app's code, and the frame protects the browser page only.

---

## Viewing files

**FEAT-124 — Richer Viewing** _(updated: 2026-12-31 by implement)_
Source spec: [spec.md](features/FEAT-124-richer_viewing/spec.md)

Every output opens at `/view/outputs/:artifactId` (back link to its run, name, facts, **Download**, content filling the window, up to 90rem), and every profiled attached file at `/view/files/:uploadId`. **Open** on a run's file carries `previewConfirmed` in history state, so generated HTML shows at once; any other way there waits for **Show preview**, and no address can skip it. One `TableViewer` serves both pages: search, sort by heading (ascending, descending, file order), **Sheet** when there is more than one, sticky heading row and first column, numbers right-aligned. The server does the work in `GET /api/artifacts/:id/rows` and `GET /api/uploads/:id/rows` (`sheet`, `search`, `sort`, `direction`) inside the 50,000-row window, and the page says when that is only part of the file. Sorting reads the file twice and holds one cell for each row; ambiguous dates sort as text and the page says so. Search text and sheet names are never logged or repeated in an error.

PDF pages are drawn to a canvas by the bundled PDF.js, one at a time, with nothing in the file run. A preview frame cannot move to another site (`frame-src 'self'` on the app page), and every output is sent with `Connection-Allowlist: ()`, which closes WebRTC, `preconnect`, and direct tabs in Chrome and Edge only; `live-frame-containment.test.ts` proves it in real browsers and runs in CI. The code contract asks for SVG charts of at most 10,000 points, because WebGL scatter and line charts cannot run in the frame.

---

## Results library

**FEAT-120 — Results Library** _(updated: 2026-12-31 by implement)_
Source spec: [spec.md](features/FEAT-120-results_library/spec.md)

`/results` lists every task's outputs, newest first, 20 at a time, from `GET /api/artifacts` (closed `ResultsPageSchema`, cursor by artifact id). Outputs of failed and rejected runs are listed with the run's state; undeclared files say **Not listed**. The title opens the file on its full-size page (HTML still waits for **Show preview** there), and a link leads to the run by its number. Search covers title, filename, description, and task name, never contents. Filters are kind (four groups in `RESULT_TYPE_GROUPS` that cover every type once), favorites, and first and last day in the browser's time zone. The page address is the only source of search and filters. Nothing polls.

`artifact.favorite` is a mark set with `PUT /api/artifacts/:id/favorite` (origin guard, repeatable). The star is on Results and on the run page, changes only after the server answers, and updates every cached list. A favorite never extends how long a file is kept; the delete dialog names each one with its run. Search text, titles, filenames, and task names are never logged.

---

## Home and navigation

**FEAT-119 — Home Page** _(updated: 2026-12-31 by implement)_
Source spec: [spec.md](features/FEAT-119-home_page/spec.md)

`/` is Home (setup on a new installation) and `/new` is New task. Home shows, from one read (`GET /api/home`, closed `HomeSummarySchema`, no query parameters): a line for running tasks, **Needs you** (the `needs_you` group), **Run again** (saved tasks by last use), **Pinned apps** as links (`GET /api/apps/pinned`, FEAT-125), **Recent results** (each task's newest `completed` run by acceptance time, with its first input file), and one sentence of numbers. Each section has at most `HOME_SECTION_LIMIT` (3) rows, **See all** only when there are more, and is absent when empty. With nothing at all, one welcome panel holds the only **New task**. **New task** never waits for the summary. The page polls only while a task runs, and deleting a task or saved task drops its cached copy.

Numbers are counted on every read from rows that still exist, once per task: completed tasks, those that ran a saved task (also a deleted one), and files of `completed` runs. Time saved is the sum of `task_template.manual_minutes`, the person's own optional answer in the save dialog (1 to 6,000 minutes, new saved tasks only), over completed reruns; without an estimate nothing is said about time.

From 768 px a top bar links to Home, Results, Saved tasks, Apps, History, New task, and Settings; below it a bottom bar has Home, Results, New task, Saved, and **More** (Apps, History, Settings). Setup and an open app show neither. The theme (**Match this computer**, **Light**, **Dark**) is in Settings → Appearance. Server health shows only when there is a problem; the database version is under Settings → **Show technical details**.

---

## Saved tasks

**FEAT-121 — Easier Saved Tasks** _(updated: 2026-12-31 by implement)_  
Source spec: [spec.md](features/FEAT-121-easier_saved_tasks/spec.md)

**Edit** on a saved task's page changes its name, description, and by-hand time (`PATCH /api/templates/:id`). The person's description is stored beside the original request, which never changes and is what new runs and repairs use. **Use this revision again** (`POST /api/templates/:id/revisions/:revisionId/restore`) appends a copy of an earlier revision, marked **Restored from revision N**; the copy keeps the source's approvals, nothing is removed, and a restore is refused with `TEMPLATE_CHANGED` when a newer revision has appeared.

A script can declare up to 8 settings (number with a range, choice, or yes/no) in `finalize_script`; it reads them from `AUTOMATE_SETTINGS`. The tool refuses a setting no script reads, and a script that reads undeclared ones. Settings are kept in the saved revision and shown with their usual values in the save dialog and under **What you can change**. **Run with another file** shows **Settings for this run** once the file fits; `POST /api/templates/:id/runs` takes `settings`, checks them before anything is written, and stores every value with the run. The code's tests always run with the usual values and the approved run with its own; when a run stops for approval, it shows a changed value beside the usual one and says so, and the run record keeps it. **Run again exactly** repeats the values. No AI is involved, and a repair is never sent the settings, so the save dialog names any the new version lost. Code without settings gets no variable and an unchanged approval digest. Values and labels are never logged.

**FEAT-111 — Save and rerun** _(updated: 2026-12-31 by implement)_  
Source spec: [spec.md](features/FEAT-111-save_and_rerun/spec.md)

Only an accepted (`completed`) run can be saved (**Save this task**, `POST /api/executions/:id/save`). Saving copies its code under the same digest, its input contract (formats, sheets, column names and types, required flags, and no rows or values), its pre-flight and clarification answers as semantic rules, and the approved runtime into revision 1 of a saved task. Revisions are immutable by database trigger and only append; a saved task survives deleting its source task, and the delete-task dialog says so. **Saved tasks** lists them with revision, last run, and run count, and each detail page leads with **Run with another file** and shows what can be changed, what it expects, and what it makes; revisions, runs, remembered choices, runtime, clock-read warnings, and code open on request.

**Run with another file** checks each slot's stored profile against the contract (blocking, advisory, and informational findings worded in `wording.ts`) and binds the new upload to the input name the code reads. A compatible file runs the saved code as a new task, with no provider session and no transmission. When the person's approval covers this code, runtime, and rules version (`template_approval`), **Start** is the go-ahead: the run goes `pending → executing` with no checks, no tests, and no second question, then waits for the result review. Otherwise it goes `pending → verifying`, re-runs its tests on a fixture synthesized from the new file, and waits at **Run it**; that approval makes the task ready again. The page says which will happen, and why, before **Start**. A mismatch is mapped by the person (column, sheet, or decision), rendered as fixed sentences, and repaired by the AI under the new file's disclosure consent without the saved code; an accepted repair can be promoted to revision N+1.

Every execution records an as-of instant, date, zone, and source, passed to Python as `AUTOMATE_AS_OF`, `AUTOMATE_AS_OF_DATE`, and `AUTOMATE_TIMEZONE`. **Run again exactly** on a saved-code run reuses its code, inputs, settings, and as-of date on today's runtime, and starts at once under the same condition; after the saved task is deleted it is checked and approved first. Rejecting a saved-code run records the feedback and offers **Repair with AI** or **Run again exactly** instead of starting an AI retry, and FEAT-106's retry refuses saved-code runs. Compatibility is about shape, not meaning.

---

## Execution History

**FEAT-117 — Results a Person Can Judge** _(updated: 2026-12-31 by implement)_
Source spec: [spec.md](features/FEAT-117-results_a_person_can_judge/spec.md)

A run page has one status line (a four-step trail for a run with a file), at most one panel with one filled button, **Result**, and one closed fold, **More about this run**, with the request, record, conversation, other runs, technical-details switch, and **Delete task**. Focus moves to the next panel only after the person's own decision. A `generating` run without a file reads **Working on an answer** on every screen; timeline items carry `inputCount`. The journey from New task to download works at 360 px, with wide tables in named, focusable scroll areas.

**FEAT-113 — Run Page Lineage & Result First** _(updated: 2026-09-28 by implement)_
Source spec: [spec.md](features/FEAT-113-run_page_lineage_result_first/spec.md)

The task page shows its runs oldest first in a scrollable lineage rail. Each connection says why the later run exists and quotes the person's guidance when present; saved runs carry **Saved as** links, and a task started from a saved task shows its origin. A settled run leads with outputs or its final text answer, followed by one outcome summary and one retry control when needed. The run record and conversation are below the result; the conversation closes when the run ends, and a remembered **Show technical details** switch controls tool, timing, token, and diagnostic lines. The run header shows duration and one provider-reported cost total.

**FEAT-110 — Execution History** _(updated: 2026-09-27 by fix)_
Source spec: [spec.md](features/FEAT-110-execution_history/spec.md)

History lists one row per task with its latest run, text search, status filters, a **Needs you** strip, and keyset paging. A task has a paged lineage rail; each run has a stable URL, its transcript and outputs, and a provenance summary that expands through the owning feature's views. **Run again** creates a linked run with optional guidance, reopens disclosure review if consent is stale, and refuses when another run of the task remains open. Runs are numbered per task from the oldest (`runNumber`, **Run 1**, **Run 2**) in the lineage, the run heading, and the **Came from run** / **Led to run** links — never by execution id; durations read in minutes and seconds, streamed agent text renders as one message, and state changes read as the phase entered. The live run page opens its WebSocket under React StrictMode.

Whole-task deletion removes database rows first and then the task's upload and artifact trees plus each execution's run, script, and raw agent-session trees. Startup cleanup removes residue after interrupted deletion; attached records are never purged by age. `pending`, `generating`, `verifying`, `executing`, and `waiting` interrupt on restart with phase-specific messages, while approval and review gates survive. Graceful shutdown records a separate reason. The API adds list, timeline, record, and delete routes plus task counts, with `nosniff` on all `/api` responses. Restart reconciliation, the parked-run lookup, and **Needs you** are served by the `execution_active` and `execution_parked` partial indexes, whose status lists are written as literals. The end-to-end suite covers prior outputs, the restart partition including gates that still work after a restart, one open run per task, deletion of every row and file with an outside link left intact, startup cleanup, and a provider that must never be opened. This preview relies on browser same-origin policy for history reads; it has no local account access control.

---

## Results & Outputs

**FEAT-117 — Results a Person Can Judge** _(updated: 2026-12-31 by implement)_
Source spec: [spec.md](features/FEAT-117-results_a_person_can_judge/spec.md)

Before a successful run waits for review, Auto-Mate counts the rows and columns of its CSV and Excel outputs and stores them once per script run. **Result** shows them beside the input's rows (only when exactly one input table holds rows), with added and missing columns, and points out empty tables. The script's own notes (at most 10 of 300 characters) appear apart as **What the script says it did**, marked unchecked. Counting stops at `AUTOMATE_MAX_EVIDENCE_ROWS` (1,000,000) or `AUTOMATE_EVIDENCE_TIMEOUT_MS` (30,000), is stored as `measured`, `partial`, or `unavailable`, never changes the run's outcome, and never blocks the answer. `GET /api/executions/:id/record` returns `evidence` and `scriptAccount`; neither enters a prompt or a log. Output files are rows with **Open** and **Download**.

**FEAT-122 — Offline Maps** _(updated: 2026-12-31 by implement)_
Source spec: [spec.md](features/FEAT-122-offline_maps/spec.md)

A request for a map turns latitude and longitude columns into points over a bundled Natural Earth 5.1.2 outline (coastlines, lakes, borders, larger towns; no streets). Generated code calls the application-owned `automate_map.write_point_map`; contract rule 14 requires it, and forbids Plotly's own map types and looked-up or invented coordinates. The output is an ordinary self-contained `plotly-html` file: preview policy, viewer, and database are unchanged. At most 8,000 points are drawn, evenly through the rows; the caption counts undrawn and unusable rows. Colors are at most 8 groups, or a scale for numbers with more than 12 values.

The helper and outline are deployed to `env/support/`, which is the only `PYTHONPATH` entry, compared with the committed files at readiness, and repaired offline. `MAP_SUPPORT.version` is part of the runtime fingerprint. When the request asks for a map, **Things to know** in the disclosure review says it shows outlines only, or that there will be none because the file has no coordinate columns (`hasCoordinates`). The pothole sample asks for a map colored by severity.

**FEAT-109 — Results, Outputs & Downloads** _(updated: 2026-09-25 by implement)_
Source spec: [spec.md](features/FEAT-109-results_outputs_downloads/spec.md)

When a run settles, every file the script wrote — declared in `manifest.json` or not — is moved into `artifacts/{taskId}/{artifactId}{ext}`, digested, typed from a fixed nine-type policy (never `.svg`), and recorded; undeclared files are kept and marked, and files that cannot be kept are counted and shown, never fatal and never changing where the run lands. The result panel lists each output with **Open**, which leads to its full-size page (FEAT-124), and a download. Viewers: server-paged tables for CSV/XLSX (cells as text, formula-like cells counted but never rewritten), images, Markdown with raw HTML disabled, text/JSON heads, PDFs drawn page by page, and HTML/Plotly in a frame shown only after an explicit choice that grants scripts and nothing else, over bytes served with a deny-by-default CSP — a browser guarantee only, since the script ran unisolated. **Download all** streams a store-only ZIP. A run with nothing, or less than promised, shows a headline, detail, and next steps wired to real controls. Seven read-only endpoints for one run or output serve lists, bytes, pages, previews, and archives with `nosniff` and an SHA-256 ETag; outputs live for the life of the task and are deleted with it, never by age.

---

## Verification & Execution

**FEAT-117 — Results a Person Can Judge** _(updated: 2026-12-31 by implement)_
Source spec: [spec.md](features/FEAT-117-results_a_person_can_judge/spec.md)

The approval panel **Run this on your file?** shows what the run will read, what it will make, what it will use (FEAT-123), what was assumed (each choice with its source), warnings in plain words, and the three fixed caveats. Digests, checks, and the runtime line appear only with technical details on. `finalize_script` takes up to 10 `assumptions` of 300 characters; a missing record is said to be missing, never shown as none. A default changed in the disclosure review is recorded as the person's and used, and a saved task keeps the stated assumptions.

**FEAT-123 — Checked Code and Approved Access** _(updated: 2027-01-01 by implement; complete)_
Source spec: [spec.md](features/FEAT-123-restricted_runner/spec.md)

The fixed rules return two lists. **Findings** must be rewritten: access that is hidden, and places nobody can approve (Auto-Mate's data, `localhost`, password and key stores, startup folders, programs that run other code). **Access** is what the code names plainly: websites, other folders, and other programs. `finalize_script` needs a reason for each entry and refuses a reason for something unused. The approval shows them under **What it will use**; a run from before this says it was not recorded. **Ask for another way** cancels and starts the next request with "Do this without using …". An approved run has no extra guard.

- The AI hears about a broken rule at once from `write_script` and `write_test`, without using an attempt. If it never fixes the code, Result lists each place and what to change, and offers **Try another AI model**.
- Each set of files is read once per rules version (`ACCESS_RULES_VERSION`, by digest).
- While tests run, a pytest plugin switches off the network, other programs, and other folders.
- `requests`, `beautifulsoup4`, and `lxml` are included libraries.
- Approved saved code starts at once; see FEAT-111.

**Added libraries.** `request_library` takes one to five names and a reason. `LibraryService` chooses versions with uv and checks known problems (OSV), origin and age (PyPI), and ready-built files; a failed check is told to the AI and asks nothing. Popular libraries (fixed list) and ones allowed before from the same owner are added without a question; others wait in `waiting` with **Add it** / **Don't add it**, outside the AI's question limit. Each combination is a `library_set` with its own environment under `envs/`; code versions and saved revisions point to it, and every later step uses it. Approval lists the libraries under **What it will use**. Settings lists the allowed ones with **Remove**.

- A saved task rebuilds a missing environment from the stored lock, with a step in the run, and asks nothing.
- Sets of saved tasks are looked up at OSV once a day in the background. A malicious report refuses **Start** and **Run again exactly** with `LIBRARY_REPORTED` and offers **Repair with AI**; other new problems are a note. Running work is not stopped.
- Environments unused for 30 days are removed, never while a run is active.

Measured on Windows: reading a script 0.3 s, adding a library 4 to 10 s, **Start** to script 0.3 s, and none of 50 ordinary scripts sent back. `safety-claims.test.ts` refuses old or false claims about safety on every page, in the app's source, and in the AI prompts.

**FEAT-118 — Safeguards for Unrestricted Runs** _(updated: 2027-01-01 by implement)_
Source spec: [spec.md](features/FEAT-118-safeguards_for_unrestricted_runs/spec.md)

Before any generated Python starts, the app reads every script and test file as text (`ast` only, nothing imported or run) and refuses to start code that breaks one of eight rules: `network_access`, `other_program`, `native_code`, `runtime_code`, `outside_path`, `hidden_route`, `protected_place`, or `unreadable_code` (what they refuse: FEAT-123). `SafeguardedPythonRunner` wraps the runner, so the check covers the agent's tests, the app's own test re-run, and approved runs, including saved code. It fails closed: a check that cannot finish starts nothing and reports `CHECKER_UNAVAILABLE`.

- During generation, a block uses up the attempt, records it as `blocked`, and gives the agent the rule and line so it can repair.
- During verification, `safeguard` is the second of eight checks. A block marks the later six as not run and settles the run as `SAFEGUARD_BLOCKED`.
- A saved task whose code breaks a new rule is blocked on rerun; the page names the saved task as the cause, not the file, and offers **Repair with AI**.

New task shows a notice, until **Got it**, that programs run with the person's own access and cannot be contained, with the rules for the invited pilot. Settings keeps the same text, and a reminder sits above **Run it**. The check lowers the chance of an accident; it is not isolation, and code that gets past it has this application's file and network access.

**FEAT-108 — Locked Python Runtime Execution** _(updated: 2026-12-30 by implement)_
Source spec: [spec.md](features/FEAT-108-python_runtime_execution/spec.md)

Auto-Mate ships two committed uv environments and pins CPython 3.14.6. It prepares them in the background or when requested, records resolved packages and a runtime fingerprint, exposes readiness through the local API and Settings, and retries failed preparations. A run awaits readiness before its approval gate, then uses a digest-checked launcher and the existing three-method `PythonRunner` seam. Script runs record the lock digest, output bytes, and any limit breach. Wall-clock and output caps apply on every platform; macOS and Linux also set a hard file-size limit, and Linux a hard address-space limit. Windows and macOS have no memory cap (macOS refuses `RLIMIT_AS`). These measures prevent dependency drift and bound some resource use; generated code still has this application's file and network access. The opt-in live suite exercises real uv and Python, and CI is configured for Windows, macOS, and Linux.

The launcher emits an explicit limit marker when it enforces a memory or file-size cap. A script choosing exit code 93 or 94 without that marker is reported as an ordinary script failure.

A failed real run settles with the code for its kind: a typed start failure or `RUN_START_FAILED`, `SCRIPT_LIMIT_EXCEEDED`, `SCRIPT_FAILED`, `RUN_MANIFEST_MISSING`, or `RUN_OUTPUT_MISSING` (a declared file is absent). Rows from before FEAT-114 keep `RUN_OUTPUT_MISSING`.

**FEAT-107 — Independent Verification & Execution Gate** _(updated: 2026-12-30 by implement)_
Source spec: [spec.md](features/FEAT-107-verification_execution_gate/spec.md)

A finalized script hands off from generation to `verifying`. The app then runs eight checks itself, with no model call:
- integrity of the sealed files and reproducible test data;
- the safeguard check (FEAT-118), which stops the later checks when it blocks;
- the entrypoint, the declared outputs, and the required input columns against the file's profile;
- `ruff --isolated` and `bandit` with an app-owned config and ini, run from `~/.automate/verify-env/`;
- the tests, re-run against rebuilt synthetic data. pytest runs with `--color=no` and its summary is read after stripping ANSI escapes, so an inherited `FORCE_COLOR` (as under `pnpm dev`) cannot turn a passing run into "could not run".

Failing tests, bandit HIGH/HIGH, ruff `E9`/`F6`/`F7`/`F82`/`invalid-syntax`, missing columns, failed contract or integrity checks, and any check that could not run all block, and the run settles `failed` with a readable verdict. Everything else is advisory. Results bind to the code digest and a runtime fingerprint (Python, platform, and packages; not `uv` or the checkers), so a runtime change forces re-checking.

A passing run parks at `awaiting_approval`. The gate shows reads, writes, checks, the runtime, and fixed caveats, and runs only on **Run it**. The approval binds to the code, the runtime, and the displayed intent's digest; `openGated` re-compares them before anything spawns. The script runs against a verified copy of the file in `runs/{id}/input/`. Exit 0 with a complete manifest parks at `awaiting_review`: accepting completes the run, and rejecting stores the feedback and starts a linked `feedback` retry. Both gates survive a restart and hold no concurrency slot. Six endpoints under `/api/executions/:id/…` serve the flow, and the existing abort cancels every leg. The input copy and checker setup are hygiene, not isolation.

---

## Data Ingestion & Disclosure

**FEAT-114 — Solid Baseline** _(updated: 2026-12-30 by implement)_
Source spec: [spec.md](features/FEAT-114-solid_baseline/spec.md)

Header detection tries three rules in order: distinct labels above a typed column; blank or repeated labels above a typed column; labels above an all-text table whose values differ from them (thresholds in `HEADER_EVIDENCE`). The last two add a `header_inferred` note. No header, or a header inferred over all-text columns, is a required question with one shared key kind; an inferred header over a typed column is a listed default. A column without a heading has `originalName: ''` under a header row, is written blank in fixtures, and shows **(no heading in the file)**. Columns written with a decimal comma stay `string` and get a `decimal_comma_numbers` note, whose `formats` says whether a thousands reading also fits; it appears in the file panel, under **Things to know** in the review, in the disclosure text, in comma-style fixture values, and as a rule in the code contract. `findProfiledColumn` matches saved column names by profiled name, then position or first-row heading when header detection differs; compatibility, rules, repair, and `contract_inputs` all use it. Remembered answers stored as labels are read as option values.

All text files are LF (`.gitattributes`, checked by `scripts/check-line-endings.mjs` in lint and test). `ci.yml` runs build, lint, typecheck, and tests on three systems and blocks critical dependency advisories; the live Python workflow also runs the hostile-config check against the real checkers.

---

**FEAT-112 — Typed Answers & Follow-up Questions** _(updated: 2026-09-28 by implement)_
Source spec: [spec.md](features/FEAT-112-typed_answers_follow_up/spec.md)

Every agent clarification offers the person a typed answer, including questions with choices through **Something else…**. Answers are trimmed and capped at 2,000 characters; blank answers are rejected. The UI shows readable choice labels or quoted own-words answers, and shared plain-English rules guide the agent in text-only and file runs. The agent receives how each answer was given and may ask a short follow-up in the same session when an own-words answer is unclear, contradictory, or unworkable. One follow-up per parent and two follow-up levels are allowed; accepted follow-ups do not spend the three-original-question cap. Other attempted follow-ups become ordinary counted questions. The transcript shows the parent context, the run record counts follow-ups, and saved-task notes and later runs carry readable answers in chain order. Question and answer text are excluded from application logs.

---

**FEAT-104 — CSV/XLSX Ingestion & Profiling** _(updated: 2026-09-24 by implement)_
Source spec: [spec.md](features/FEAT-104-csv_xlsx_ingestion_profiling/spec.md)

People attach up to five `.csv`/`.tsv`/`.xlsx` files (50 MB each) through `POST /api/uploads`. Each file is streamed to disk under a mid-stream size cap, format-sniffed from its content (legacy `.xls` is refused with re-save guidance), and profiled locally in Node in one bounded-memory pass. The profile covers encoding, delimiter, and header detection; per-column types with day/month versus month/day ambiguity flagged, never guessed; statistics; the first 10 rows; and structured findings. The only representation that may ever leave the machine is a deterministic disclosure payload capped at 64 KiB: 10 sample rows with 200-character cells, and frequent values only for columns under 1,000 distinct values, degraded in a fixed, recorded order. Nothing is transmitted by this feature. `POST /api/tasks` with `uploadIds` claims analyzed uploads in the task's own transaction. Files are kept byte-for-byte for the life of the task, and unattached uploads are swept after `AUTOMATE_STAGED_UPLOAD_TTL_HOURS`.

**FEAT-105 — Disclosure Review & Clarification Behavior** _(updated: 2026-09-26 by fix)_
Source spec: [spec.md](features/FEAT-105-disclosure_clarification/spec.md)

Attachment tasks now stop at a disclosure review showing the literal bounded file description, recipient provider/model, required ambiguity decisions, applied defaults, and a separate diagnostics choice. Consent is pinned to the exact payload digest and recipient, verified again before transmission, and recorded with durable context or filtered-diagnostic receipts. Default-deny diagnostic filtering drops unknown output and masks user literals. The agent can ask up to three original persisted meaning/data-loss questions through `request_clarification`; accepted questions park the execution without consuming an active slot, answers resume it, and cancellation or restart settles the wait honestly. FEAT-112 adds bounded follow-ups outside that original-question cap. Conversation events render questions, answers, waiting state, and expandable exact-byte receipts as text only. This is a transmission-consent boundary, not an execution-isolation boundary.

On a retry, earlier answered agent questions for the same task are included as bounded application text, alongside the prior pre-flight answers.

---

## Code Generation

**FEAT-106 — Code Generation & Agent Repair Loop** _(updated: 2026-12-30 by implement)_
Source spec: [spec.md](features/FEAT-106-code_generation_repair/spec.md)

For a task with approved files, the agent writes Python and pytest tests through four application-owned tools (`write_script`, `write_test`, `run_tests`, `finalize_script`, beside `request_clarification`) and has no filesystem, shell, or network tool. Files land in the database first; each `run_tests` seals the draft into an immutable `code_version` whose SHA-256 digest covers its file set, projects it to `scripts/{executionId}/attempt-{n}/`, and runs pytest against synthetic fixtures built from the approved disclosure payload — the real upload is never opened. Attempts are capped by `AUTOMATE_MAX_GENERATION_ATTEMPTS` (default 3) counted in the database; wall clock (`AUTOMATE_GENERATION_TIMEOUT_MS`, 10 min) and an off-by-default spend cap also apply, and a refusal is recorded and rendered, never thrown. Test output reaches the model only through FEAT-105's default-deny diagnostic filter as a recorded `diagnostics` transmission; without that consent scope the loop refuses instead of repairing. A run settles `completed` with a final version (tests passing or not — FEAT-107 judges), or `failed`/`aborted` with a plain-English reason; a failed run offers a guidance retry that starts a new linked execution reusing valid consent and prior pre-flight and agent clarification answers.

A draft the safeguard check blocks (FEAT-118) runs no tests: the attempt is recorded as `blocked`, counts toward the cap, and the agent is told the rule and line.

An abort during fixture preparation cancels that work and settles the execution as `aborted` without opening a provider session.

---

## Task Execution & Conversation

**FEAT-117 — Results a Person Can Judge** _(updated: 2026-12-31 by implement)_
Source spec: [spec.md](features/FEAT-117-results_a_person_can_judge/spec.md)

A request without a file is answered in words or becomes a mini app (FEAT-125); it cannot make a file. New task says so under the file area, and the AI is told Auto-Mate's scope, to name the CSV or Excel file a new task needs, and not to paste programs to save. Its prompt is built by `assemblePromptContext`, like every other.

**FEAT-104 — Composer File Attachment** _(updated: 2026-09-24 by implement)_
Source spec: [spec.md](features/FEAT-104-csv_xlsx_ingestion_profiling/spec.md)

The New task composer accepts dropped or chosen CSV/XLSX files. It pre-checks extension, size, and count with the server's exact messages, shows determinate upload progress and then "Analyzing…", and blocks **Start task** until every file settles. A lazily loaded preview renders each file's sheets, columns, statistics, sample rows as plain text only, and plain-English findings, stating that nothing has been sent. Failed files show the server's message with **Retry**; **Remove** deletes a staged upload. Text-only tasks work as before.

**FEAT-103 — Task Description & Conversation Surface** _(updated: 2026-09-26 by fix)_
Source spec: [spec.md](features/FEAT-103-task_conversation_surface/spec.md)

People can submit a text-only task, follow its persisted conversation live, and cancel an active provider run. REST owns commands and replay while a resumable WebSocket carries the live tail; per-execution sequence numbers prevent gaps and duplicates, and server restarts convert active runs into readable `EXECUTION_INTERRUPTED` failures. The React surface safely renders normalized user, assistant, tool, turn, state, and failure events without exposing raw provider logs or SDK types.

The development server proxies WebSocket upgrades as well as REST requests. Cancellation before provider setup completes settles `aborted` without sending a prompt.

---

## AI Provider Integration

**FEAT-116 — Guided First Run & AI Service Connection** _(updated: 2026-12-30 by implement)_
Source spec: [spec.md](features/FEAT-116-guided_first_run/spec.md)

A new installation opens `/setup`: connect an AI service, see what is sent, finish a sample task (`potholes.csv` or `shop-sales.csv`). It resumes after a restart, can be skipped, and is reachable from Settings; progress lives in `app_meta` behind `GET /api/setup` and `POST /api/setup/events`. A person uses what Pi already has (environment variable or their own Pi sign-in, never edited) or a separate sign-in made in the app with a key or an account (`/api/agent/sign-ins`), saved only in `~/.automate/pi/auth.json`. A refused key is not saved unless **Save anyway** is chosen, and no response, page, or log contains one; generated code could still read the file.

`POST /api/agent/check` sends one short message and ends as `works`, `no_credential`, `not_renewed`, `model_unknown`, `temporary`, or `refused`; runs use the same wording and codes. `GET /api/agent/readiness` lets New task, the disclosure review, Run again, review feedback, and repair stop before a request is written when nothing is connected; saved tasks still run. New task offers up to three ideas made locally from the attached file's columns and keeps an unfinished draft while the person visits setup. Services, names, sign-in methods, and models come from Pi only.

**FEAT-102 — Pi Provider Interface & Configuration** _(updated: 2026-12-30 by implement)_
Source spec: [spec.md](features/FEAT-102-pi_provider_interface/spec.md)

The application reaches an AI coding agent only through `AgentProvider.open(options)`, whose session exposes `run(prompt)`, `subscribe(listener)`, `abort()`, and `close()` and emits a closed five-member event union (`tool_started`, `tool_finished`, `assistant_text`, `turn_finished`, `failed`). The Pi SDK (pinned at `@earendil-works/pi-coding-agent@1.12.0`) is confined to one adapter directory by an ESLint rule and a source-text scan; built-in tools are off by default and no ambient Pi settings, extensions, skills, prompts, themes, or context files reach a session. Provider and model selection lives in `~/.automate/config/agent.json`, credentials in `~/.automate/pi/`, and session logs in `~/.automate/agent-sessions/<executionId>/`. Mid-run provider failures surface as a `failed` event with `outcome: 'failed'` rather than a rejection; startup problems are typed `AGENT_*` errors and never a degraded client.

An abort before `run()` is remembered, and `run()` returns `aborted` without sending a provider prompt. The sanitizer exact-matches the secrets Pi resolves for the session, and they are removed before the raw session log is written. Pi's cache warming and analytics are off, each runtime is disposed when its session or probe ends, a stored credential that does not resolve reads as `unavailable`, and providers without a model are left out. `sdk-contract.test.ts` checks the real SDK without network.

**FEAT-102 — Agent Settings Page & API** _(updated: 2026-12-30 by implement)_
Source spec: [spec.md](features/FEAT-102-pi_provider_interface/spec.md)

`/settings` shows the service and model in use with the result of the last check, runs **Test connection** (`POST /api/agent/check`), changes the service or model, and switches, replaces, or removes the sign-in (FEAT-116). `GET`/`PUT /api/agent/config` holds the selection, `null` before a choice; `GET /api/agent/providers` lists what Pi reports. None returns a credential value. `pnpm doctor --agent-smoke` and `POST /api/agent/test-connection` make a full session round trip with one `status` tool. Every payload crossing out of the SDK passes a four-pass sanitizer whose exact-match scrub, fed with the secrets Pi resolves for the session, is the only hard guarantee.

---

## Application Foundation

**FEAT-101 — Project Bootstrap & Application Shell** _(updated: 2026-09-26 by fix)_
Source spec: [spec.md](features/FEAT-101-project_bootstrap/spec.md)

Developers can install the pinned workspace, run `pnpm doctor`, and start the local server and browser shell together with `pnpm dev`. The shell provides New task, History, Saved tasks, and Settings navigation, a persistent light/dark theme choice, and a live connected, degraded, or unreachable server status. Startup prepares the configured data directory and SQLite metadata migration; `GET /api/health` reports version, uptime, database status, schema version, and data root. API errors use one correlation-ID envelope, and the server listens on loopback by default. Later features provide task execution; this developer preview has no enforced isolation boundary.

The server uses Node's watch mode with `tsx` and the browser server requires port 5173, so the configured origin guard and live API proxy stay aligned.
