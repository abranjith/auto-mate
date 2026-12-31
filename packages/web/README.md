# @automate/web

 The React application for the Auto-Mate developer preview. It has a New task composer with CSV/XLSX attachment, local profile preview, blocking disclosure review, a durable clarification-aware conversation page, Saved tasks, a searchable History page, provider Settings, theme switching, and live server status.

From the repository root, run `pnpm install` then `pnpm --filter @automate/web dev`. The development server listens on `127.0.0.1:5173` and proxies `/api` to the local server on port 4317. Run `pnpm --filter @automate/web build`, `pnpm --filter @automate/web test`, and `pnpm --filter @automate/web typecheck` to verify it.

Components use semantic classes from `src/design-system/tokens.ts`. Routes live under `src/routes/`; the TanStack Router plugin regenerates `src/routeTree.gen.ts` during build and development. `src/api/api-client.ts` validates the shared health contract and decodes the server error envelope.

`src/routes/setup.tsx` and `src/components/setup/` are the guided first run (FEAT-116): one open step at a time, driven by `GET /api/setup`. `sign-in-form.tsx` shows whatever Pi asks and is shared with Settings. A key lives only in the field's own state, is sent with a plain request rather than a query or mutation, and is cleared once sent. `provider-notice.tsx` is the one notice for a missing or failing connection. `src/components/conversation/task-draft.tsx` keeps an unfinished request while the person visits setup, and `example-requests.tsx` offers ideas from the column types in `@automate/core`.

`src/routes/settings.tsx` and `src/components/settings/` show the service in use, **Test connection**, and which sign-in is used, with switch, replace, and remove. No page renders a credential value. `src/api/agent-queries.ts`, `connection-queries.ts`, and `setup-queries.ts` hold the hooks over the shared contracts. Tests live under `src/__tests__/`, mirroring the source tree, rather than beside their routes/components.

`src/__tests__/e2e/` holds the browser test of the first-run journey. `pnpm test:e2e` from the repository root builds the app and runs it against `packages/server/src/__tests__/support/journey-server.ts`; set `E2E_BROWSER_CHANNEL=chrome` or `msedge` to use an installed browser.

`src/components/conversation/` renders the seven normalized conversation event kinds, status, cancellation, connection health, and safe failure details. Assistant output uses `react-markdown` with raw HTML disabled; tool payloads render as text. `src/api/use-execution-stream.ts` loads durable REST history before opening the WebSocket tail, deduplicates by sequence number, reloads on gaps, and reconnects with backoff.

`src/components/ingestion/` holds the composer's file attachment:

- `file-drop-zone.tsx`: a labelled file input and drop surface. Client-side pre-checks use the server's own messages from `@automate/core`.
- `use-attachments.ts`: per-file upload state.
- `upload-list.tsx` and `upload-progress.tsx`: determinate transfer progress, then an indeterminate "analyzing" state.
- The lazily loaded `profile-panel.tsx`, with `sheet-tabs.tsx`, `column-table.tsx`, `sample-rows-table.tsx`, and `profile-notes.tsx`.

`src/api/upload-mutations.ts` uploads with XMLHttpRequest, because `fetch` cannot report upload progress. Every cell from a file renders as a text node: no `dangerouslySetInnerHTML`, no Markdown, and formula-like cells are marked rather than interpreted.

See [Task Description and Conversation Surface](../../docs/features/task-conversation-surface.md) and [CSV and XLSX Ingestion and Profiling](../../docs/features/csv-xlsx-ingestion.md) for the user flows and protocol.

Before a task with attachments starts, `src/components/disclosure/` shows the literal provider-bound text, provider and model, truncation notes, required pre-flight choices with no preselection, overridable defaults, and a separate default-on choice for filtered repair diagnostics. Consent is posted before task creation; a failed or stale consent never posts the task. File content and model-written questions render as text nodes only.

The conversation surface renders clarification requests and answers in event sequence, shows a waiting banner with the existing cancel action, and expands disclosure receipts on demand. Receipt expansion fetches the exact stored approval snapshot; the compact line does not fetch or expose those bytes.

`src/components/generation/` renders a generation run: a progress line with the attempt and time budget, a collapsed card for each code version that fetches file content only when opened, and test results with the filtered failure text. When output lines were withheld, it says so in a sentence. A blocked attempt says what the code tried to do and loads neither failure text nor test data. On every attempt that ran, the fixture note states that the tests ran on synthetic rows and that the real file has not been read. After a failed run, a panel accepts guidance and starts a retry through `POST /api/executions/:id/retry`. `src/api/generation-queries.ts` holds the fetchers. Generated code, the agent's summary, and diagnostics render as text nodes only.

`src/components/safeguards/unrestricted-run-notice.tsx` holds FEAT-118's notice and pilot rules. **New task** shows it until **Got it** is selected, remembered in this browser; **Settings** always has it in the fold **What runs on your computer**. The wording comes from `@automate/core` and nowhere else.

After generation, `src/components/verification/gate-section.tsx` shows FEAT-107's part of a run. `verification-report.tsx` lists the eight checks with blocking or advisory badges and expandable findings grouped by file. `run-intent-panel.tsx` is the gate: what will be read and written, the check verdict, the runtime line, and the three caveats verbatim. **Run it** stays disabled until warnings are acknowledged, and a stale page is refetched. `src/components/execution/` shows the run in progress, with the honest access line, and its result. `src/components/review/review-panel.tsx` asks "Did this do what you wanted?" and takes feedback for a retry. `src/api/verification-queries.ts` holds the fetchers. Finding messages, the agent's summary, manifest text, and captured output render as text nodes only.

`src/components/artifacts/` is the outputs section (FEAT-109). `artifact-list.tsx` shows the run's differences in words, **Download all** with the count and total size, and one `artifact-card.tsx` per file: name, type, size, the script's title and description as text, a **Not listed** badge for undeclared files, **Show preview**, and **Download**. Viewers are lazy-loaded: `artifact-table.tsx` (server-paged, every cell as text, the formula notice), `artifact-image.tsx`, `artifact-markdown.tsx` (which imports `MARKDOWN_OPTIONS` from `assistant-message.tsx`, so there is one markdown policy), and `artifact-text.tsx`. `artifact-frame.tsx` renders generated HTML and PDF only after an explicit click, in an iframe whose `sandbox` value comes from `SANDBOX_ATTRIBUTE` and grants scripts and nothing else, under `describeArtifactSafety` verbatim; a test fails if the same-origin token ever appears in this package. `no-outputs-panel.tsx` renders `describeRunOutcome` with one real control per next step. `src/api/artifact-queries.ts` holds the fetchers and URL builders.

`src/routes/history.tsx` lists one row per task with search, status filters, a **Needs you** strip, keyset paging, and refresh while visible runs are active. The task route shows a paged run timeline; `/tasks/:taskId/runs/:executionId` gives each run a stable record URL. `src/components/history/` composes the owning features' detail views, offers **Run again** on the latest terminal run, reopens disclosure review when approval changes, and confirms whole-task deletion with counts and an open-run guard. Finished run pages do not open a WebSocket. See [Execution History](../../docs/features/execution-history.md).
