# Auto-Mate

Auto-Mate is a local app in development for turning plain-language data tasks into repeatable outputs. The developer preview includes the application shell, AI provider configuration, a task conversation surface, CSV/TSV/XLSX attachment with local profiling, a review of exactly what will be sent before a task starts, agent clarification questions, code generation with an agent repair loop, independent verification and execution, output viewing and downloads, browsable task history, saved tasks, and small apps the AI makes on request. You can describe a task, follow the persisted agent conversation live, reconnect without losing its ordered transcript, and cancel an active run. You can answer agent questions with a choice or in your own words; the agent can ask a short follow-up when a typed answer needs clarification. A guided first run connects an AI service and finishes a sample task. Settings shows the service and sign-in in use, tests the connection, and changes either. For a task with approved files, the agent writes a Python script and its own tests, tests them against synthetic data built from the approved file description (the real file is not opened during generation), repairs the script within a limited number of attempts, and offers a guidance retry when a run fails. Auto-Mate then checks the final script itself without contacting an AI, asks you before running it once on a copy of your file, and asks whether the result is what you wanted. History lets you reopen past runs, follow why each run started, and delete a whole task. A finished run leads with its outputs, answer, or outcome, with its record and conversation below in collapsible sections; a remembered switch reveals technical details. An accepted run can be saved and run with another file after a fit check; code you already approved then starts at once. When a task needs a Python library that does not come with Auto-Mate, the AI can ask for it, and Auto-Mate checks the library before adding it.

> **Developer preview — no enforced execution isolation.** Generated code runs without an isolation boundary in this milestone: the agent's generated tests, and the approved script's run on a copy of your file, run as Python with this application's own access to your files and network. It can read any file this application can read. Tests run with the network, other programs, and other folders switched off, but code can get around that too. The agent itself has no file, shell, or network tool, but that limits the agent, not the code it writes. Working directories, locked dependencies, the pinned interpreter, `PYTHONSAFEPATH`, the input copy (which protects your original only from a buggy script), origin checks, and the loopback address are not security boundaries or network restrictions. Before code first runs, Auto-Mate reads it and refuses code that breaks [its rules](docs/features/verification-execution-gate.md#what-auto-mate-refuses-to-start). Before you approve a run, it shows you [the websites, other folders, other programs, and added libraries](docs/features/verification-execution-gate.md#what-the-code-will-use) the code will use. That lowers the chance of an accident, but a script can get around it, and Auto-Mate does not read the code inside libraries. This version is for a small invited pilot that follows [the pilot rules](docs/features/verification-execution-gate.md#who-may-use-this-version).

## Prerequisites

- Node.js **>=24.15.0 <25** (the checkout pins 24.15.0 in `.nvmrc`).
- pnpm **11.5.2**, pinned in `package.json`, and Git for a local checkout.
- `uv` is needed for tasks with attached files. Auto-Mate uses it to install its pinned CPython **3.14.6** interpreter and prepare separate locked environments for generated scripts/tests and code checkers. The server starts without `uv`; `pnpm doctor` warns, and a task that needs Python fails with `PYTHON_RUNTIME_UNAVAILABLE` until `uv` is available. First preparation may download the interpreter and package wheels, so it needs network access.

Install Node and pnpm for your platform, then reopen your terminal if the new commands are not on `PATH`:

**Windows 11 (PowerShell)** — [WinGet Node package](https://github.com/microsoft/winget-pkgs/tree/master/manifests/o/OpenJS/NodeJS/LTS):

```powershell
winget install --exact --id OpenJS.NodeJS.LTS
npm install --global pnpm@11.5.2
```

**macOS (Homebrew)** — [versioned Node formula](https://formulae.brew.sh/formula/node%4024):

```sh
brew install node@24
export PATH="$(brew --prefix node@24)/bin:$PATH"
npm install --global pnpm@11.5.2
```

**Linux (Bash)** — [Node's nvm setup](https://nodejs.org/en/download):

```sh
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.7/install.sh | bash
. "$HOME/.nvm/nvm.sh"
nvm install 24.15.0
npm install --global pnpm@11.5.2
```

For tasks with attached files, install `uv`. On Windows use `winget install --exact --id astral-sh.uv`; on macOS use `brew install uv`; on Linux use `curl -LsSf https://astral.sh/uv/install.sh | sh`. Auto-Mate installs CPython 3.14.6 through `uv` if needed. See the [uv installation guide](https://docs.astral.sh/uv/getting-started/installation/) for other methods.

## Start the preview

From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm doctor
pnpm dev
```

Open <http://127.0.0.1:5173/>. The browser server proxies both `/api` requests and execution WebSocket connections to the Express API at <http://127.0.0.1:4317/>. Port 5173 must be free; Vite reports an error instead of switching ports. The page says so under its header if it cannot reach the server. `pnpm doctor` checks Node, pnpm, and `node:sqlite` as required; missing `uv` or Python is a warning. Stop both development processes with `Ctrl+C`.

The first start opens [a guided setup](docs/features/guided-first-run.md): connect an AI service, see what is sent and what runs on your computer, and finish a sample task. You can use the Pi sign-in you already have, sign in for Auto-Mate with a key or your account, or set the service's environment variable. A separate sign-in is saved on this computer in `~/.automate/pi/auth.json`; it is never sent back to the browser or logged, but a script Auto-Mate runs has your access and could read it. <http://127.0.0.1:5173/settings> shows which service and sign-in are in use, tests the connection with one very short message, and switches, replaces, or removes the sign-in. `pnpm doctor --agent-smoke` tests a full agent session from a terminal. The services, their names, and their models come from the agent SDK, `@earendil-works/pi-coding-agent`, pinned at `1.12.0` and reachable only through Auto-Mate's own `AgentProvider` seam. [AI provider configuration](docs/features/provider-configuration.md) is the full reference.

The server begins preparing script and checker Python environments in the background after it starts listening. The first preparation can take several minutes; a task that needs an environment waits for it. **Settings → Python runtime** shows each environment's status, installed packages, and **Prepare now** control for a retry. See [Python Runtime and Script Execution](docs/features/python-runtime-execution.md) for its fixed package sets and preparation behavior.

After setup, the app opens on [Home](docs/features/home-page.md): what waits for you, saved tasks to run again, recent results, and your own numbers. Select **New task** (<http://127.0.0.1:5173/new>), enter a task description, and select **Start task** or press Ctrl/Cmd+Enter. Auto-Mate opens the task page immediately, persists each displayed event before broadcasting it, and follows the live tail over WebSocket. The server-side run continues through browser disconnects; the page resumes from durable history when it reconnects. Use **Cancel run** while the execution is active, including immediately after starting it or while synthetic test data is being prepared. Cancellation before the provider session opens prevents a provider run. A text-only task sends only the text you type to the configured provider. See [Task Description and Conversation Surface](docs/features/task-conversation-surface.md) for the full behavior and API.

To work with data, attach up to five `.csv`, `.tsv`, or `.xlsx` files before **Start task**. Auto-Mate profiles them on this computer, then shows **Review what will leave this machine** with the exact bounded file description, provider, and model; nothing file-derived is sent until you select **Approve and start**. The agent then writes a Python script and pytest tests, runs them against synthetic data built from the approved description, and repairs the script within a limited number of attempts (three by default). Auto-Mate then runs eight checks of its own (including `ruff`, `bandit`, and a re-run of the agent's tests); a blocking finding fails the run with `VERIFICATION_BLOCKED`. Otherwise the **Run this on your file?** panel says what will be read, what will be made, and what was assumed, and nothing touches your file until you select **Run it**. The script then runs once on a verified copy of your file, and the result shows how many rows it has beside your file and what the script says it did. The run completes only when you answer **Yes, this is what I wanted**; **No — here's what's wrong.** starts a new linked run with your feedback. Passing checks on synthetic data is not proof the script works on your real file. A failed run offers **Try again** with optional guidance, which starts a new linked run that reuses your approval and includes earlier answers to agent questions. See [Disclosure Review and Clarification](docs/features/disclosure-review-clarification.md), [Code Generation and Agent Repair Loop](docs/features/code-generation-repair.md), and [Verification and Execution Gate](docs/features/verification-execution-gate.md).

Real script runs have provisional time and output limits on every platform. A confirmed limit breach names the limit reached; an ordinary script exit with code `93` or `94` is reported as a script failure unless the launcher also records the matching limit marker. A memory cap is enforced with `RLIMIT_AS` on Linux. **No memory limit is enforced on Windows.** **No memory limit is enforced on macOS.** See [Usage](docs/usage.md#understand-and-change-runtime-limits) for values and settings.

Open **History** at <http://127.0.0.1:5173/history> to find a task by name or latest run state. Open a run to see its result first, then **More about this run** for its record, its conversation, and an oldest-first rail of the task's runs. **Run again** starts a linked run after the latest one finishes. **Delete task** removes the task's local records and owned files after you confirm; finish or cancel an open run first. There is no control to delete just one run or output. **Results** lists the files of every task, with search, filters, and favorites; see [Results library](docs/features/results-library.md). See also [Execution History](docs/features/execution-history.md) and [Results, Outputs, and Downloads](docs/features/results-outputs-downloads.md).

Without a file you can also ask for a small tool, such as a checklist or a calculator. Try it, keep it, and open it again from **Apps**. Chrome and Edge 159 or newer keep what you enter; other browsers do not. A change sends the app's file to your AI service, never your data. See [Mini apps](docs/features/mini-apps.md).

After accepting a result, select **Save this task** to keep its code and input shape as a revision. **Saved tasks** lets you check another file's shape, run fitting code after fresh checks and approval without contacting an AI, or repair a mismatch after reviewing new disclosure consent. A saved-code run also offers **Run again exactly** with the same code, files, and date on the current Python runtime. See [Save and rerun a task](docs/features/save-and-rerun.md).

The API binds to `127.0.0.1` by default. `AUTOMATE_HOST` and `AUTOMATE_PORT` can change that address, but this preview has no authentication or local session protection. D10 in the [MVP plan](.spec-lite/plan_mvp.md) owns the final local-access design; the current loopback default does not settle it or isolate code execution.

## Workspace commands

| Command                     | Purpose                                                             |
| --------------------------- | ------------------------------------------------------------------- |
| `pnpm doctor`               | Report required prerequisites; warn when `uv` or Python is missing. |
| `pnpm doctor --agent-smoke` | Open one real agent session with the saved selection and close it.  |
| `pnpm dev`                  | Start the API and browser development servers.                      |
| `pnpm test:e2e`             | Check the three key journeys in a real browser with a scripted AI.  |
| `pnpm test:browser`       | Try hostile reports and apps in installed Chrome and Edge.          |
| `pnpm build`                | Type-check core and server; build the browser bundle.               |
| `pnpm test`                 | Run route generation, Vitest suites, and repository checks.         |
| `pnpm typecheck`            | Type-check the workspace packages.                                  |
| `pnpm lint`                 | Run ESLint and repository checks.                                   |
| `pnpm format`               | Format repository files with Prettier.                              |
| `pnpm db:generate`          | Generate a Drizzle migration; startup applies committed migrations. |
| `pnpm runtime:lock`         | Regenerate committed Python locks after a deliberate pin change.    |
| `pnpm basemap:build`        | Rebuild the committed map outline; needs the internet.              |

`pnpm build` does not create a deployable server bundle. Package-specific commands and current behavior are described in [Usage](docs/usage.md).

## Local data

Server startup creates the following under `~/.automate/` (your user home directory on Windows, macOS, or Linux):

```text
~/.automate/
├── data/automate.db   SQLite tasks, executions, transcripts, generated code, checks, approvals, runs, and schema metadata
├── config/agent.json  AI provider and model selection (never a credential)
├── pi/                agent credential store and model definitions
├── agent-sessions/    raw agent session logs, one directory per execution
├── artifacts/         registered output files, grouped by task
├── uploads/           attached input files: staged/ until a task claims them, then <taskId>/
├── scripts/           generated code attempts and synthetic test data, written from the database
├── env/               locked Python project for generated scripts/tests and its launcher
├── verify-env/        locked ruff and bandit checker project
└── runs/              per run: input/ (verified copy of your file), output/, and verify/ scratch
```

Set `AUTOMATE_HOME` before starting the server to use another writable data root. The [Quickstart](docs/quickstart.md) shows PowerShell and Unix shell examples.

Task records and owned files stay until you delete the whole task; there is no age-based purge of task history. Unattached staged uploads have a separate short cleanup window. Deleting local data cannot recall material already sent to an AI provider.

## Documentation

- [Quickstart](docs/quickstart.md) — installation, first launch, and choosing a provider.
- [Usage](docs/usage.md) — pages, commands, configuration, provider setup, health API, and troubleshooting.
- [Architecture](docs/architecture.md) — implemented packages, data flow, and deployment scope.
- [Project bootstrap feature](docs/features/project-bootstrap.md) — FEAT-101 behavior and limitations.
- [Guided first run](docs/features/guided-first-run.md) — FEAT-116 setup, the sample tasks, and ideas for a file.
- [Home](docs/features/home-page.md) — FEAT-119 what waits for you, saved tasks to run again, recent results, and what the numbers count.
- [AI provider configuration](docs/features/provider-configuration.md) — FEAT-102 provider settings, credentials, the agent seam, and troubleshooting.
- [Task conversation surface](docs/features/task-conversation-surface.md) — FEAT-103 task creation, live conversation, replay, cancellation, APIs, and recovery.
- [CSV and XLSX ingestion](docs/features/csv-xlsx-ingestion.md) — FEAT-104 file attachment, local profiling, exactly what the disclosure payload contains, limits, and retention.
- [Disclosure review and clarification](docs/features/disclosure-review-clarification.md) — review of what leaves the machine, pinned consent, pre-flight choices, agent questions, typed answers, and bounded follow-ups.
- [Code generation and agent repair loop](docs/features/code-generation-repair.md) — FEAT-106 generated scripts and tests, synthetic test data, attempts and limits, guidance retry, APIs, and configuration.
- [Verification and execution gate](docs/features/verification-execution-gate.md) — FEAT-107 independent checks, the approval gate, running on a copy of your file, result review, and feedback retry.
- [Python runtime and script execution](docs/features/python-runtime-execution.md) — FEAT-108 locked environments, runtime status, limits, and maintainer workflow.
- [Results, outputs, and downloads](docs/features/results-outputs-downloads.md) — FEAT-109 registered outputs, previews, and downloads.
- [Results library](docs/features/results-library.md) — FEAT-120 every task's files in one list, with search, filters, and favorites.
- [Mini apps](docs/features/mini-apps.md) — FEAT-125 small tools the AI makes, their versions, their data, and which browsers keep it.
- [Execution history](docs/features/execution-history.md) — FEAT-110 task search, past run records, linked retries, restart recovery, and whole-task deletion.
- [Save and rerun a task](docs/features/save-and-rerun.md) — FEAT-111 saved revisions, file fit checks, repair, and exact replay.
- [Run page lineage and result first](docs/features/run-page-lineage-result-first.md) — FEAT-113 run relationships, result-first layout, retry controls, and technical details.
- [Python run limits](docs/runtime-limits.md) — what a stopped run means and which platform enforces each limit.
- [Runtime maintenance](docs/runtime-maintenance.md) — committed locks, upgrades, and live verification.
- [Core package](packages/core/README.md), [server package](packages/server/README.md), and [web package](packages/web/README.md) — package-level development notes.
- [Changelog](CHANGELOG.md) — milestone history.

## Development

Every pull request runs these commands on Windows, macOS, and Linux, plus a dependency audit. Run them before sharing your work:

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

See [Work on Auto-Mate itself](docs/quickstart.md#work-on-auto-mate-itself) for line endings on Windows and what to do when the audit fails.

This project is licensed under the [MIT License](LICENSE).
