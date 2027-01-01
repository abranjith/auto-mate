# Notes: running generated code in a container

**Not planned.** The user decided on 2027-01-01 that a container is not required and may be offered later as an option. These notes are the earlier FEAT-123 design and what was measured with Podman 6.2.1 on Windows. They are kept so that work does not start from zero.

- TASK numbers below belong to this old design, not to the current [spec](../spec.md).
- TASK-001 was measured on Windows only. TASK-002 was built and then removed. Nothing else was built, and no product code uses Podman.
- The test scripts are beside this file. `speed-copy.mjs` names a folder on drive E: that no longer exists.
- Recheck versions and links before using any of this.

### 1.1 Comparison and recommendation

Checked on 2026-12-30 against primary sources. Nothing was installed and no containment experiment was run. TASK-001 supplies the measurements that paper cannot.

| Criterion | Container (Podman or Docker) | WebAssembly Python (Pyodide 314.0.8) |
| --- | --- | --- |
| **Containment** | Kernel namespaces and cgroups, and on Windows and macOS a Linux virtual machine around them. [`podman run`](https://docs.podman.io/en/latest/markdown/podman-run.1.html) provides `--network none`, `--read-only`, `--memory`, `--pids-limit`, `--cap-drop all`, and `no-new-privileges`. It restrains native code too. | Python can run arbitrary JavaScript, so the JavaScript host is the real barrier. Pydantic [retired its Pyodide runner](https://github.com/pydantic/mcp-run-python): "there's just no safe way to run Python within pyodide safely with reasonable latency". Grist's Pyodide mode [let a document start processes on the host](https://github.com/gristlabs/grist-core/security/advisories/GHSA-7xvx-8pf2-pv5g) and was moved under Deno. Node says its permission model ["does not protect against malicious code"](https://nodejs.org/docs/latest-v24.x/api/permissions.html), and the Node 24 page lists no network restriction. Deno denies files and network by default but [asks for more than one layer](https://docs.deno.com/runtime/fundamentals/security/) for untrusted code. |
| **Packages at our pins** | The committed `script-env/uv.lock` installs unchanged; it already holds CPython 3.14 Linux wheels. The official `python:3.14.6-slim-trixie` image exists for amd64 and arm64. | The pins cannot be met. The bundled lock has Python 3.14.2, pandas 3.0.2 (we pin 3.0.6), matplotlib 3.10.8 (3.11.2), and pytest 9.0.2 (9.1.1). PyPI's only Pyodide wheel for pandas 3.0.6 targets CPython 3.12, and matplotlib 3.11.2 has none. plotly, openpyxl, and xlsxwriter are pure Python and would work. [Threads, processes, and sockets do not work](https://pyodide.org/en/stable/usage/wasm-constraints.html). |
| **Speed** | Native code inside Linux. Start-up and shared-folder cost on Windows are unmeasured here. | ["Around 3x to 5x slower than native Python"](https://pyodide.org/en/stable/project/roadmap.html), plus loading pandas on every run. |
| **What the person installs** | Windows: Podman (a 29 MB installer) and WSL 2. [Podman needs Windows 11, hardware virtualization, and WSL 2.5.1 or later](https://github.com/containers/podman/blob/main/docs/tutorials/podman-for-windows.md), and no longer installs WSL itself. Turning WSL on needs administrator rights once and may need a restart. Podman 6 [dropped Windows 10 and Intel Macs](https://raw.githubusercontent.com/podman-container-tools/podman/main/RELEASE_NOTES.md). macOS: Podman and its virtual machine. Linux: the distribution's package. | Nothing. Both `pyodide` and `deno` are npm packages. |
| **Licence** | Podman is Apache-2.0. Docker Desktop is [paid for larger companies](https://docs.docker.com/desktop/setup/install/windows-install/). | Pyodide is MPL-2.0; Deno is MIT. |

**Recommendation: Podman.** Containment is the only reason this feature exists, and it is where WebAssembly is weakest: two projects that used it for this purpose withdrew or re-contained it this year. Podman also keeps the exact locked packages, so saved tasks and verification results keep their meaning. Podman is preferred to Docker because it is open source and runs without a root service. The cost is real: a person must install Podman, and on Windows turn on WSL 2, before AI-written code can run in the default mode.

**Fallbacks**, used only if TASK-001 fails:

1. **Docker**, if the failure is specific to Podman (installation, shared folders, or start-up).
2. **Pyodide under Deno**, only if containers fail as a category on Windows, and only after the user agrees, because it lowers containment and changes package versions.

| Task | Changes with Docker | Changes with Pyodide under Deno |
| --- | --- | --- |
| 002 | Detects `docker`; no machine states, only "installed but not running" | Detection removed; `deno` and `pyodide` become exact-pinned dependencies |
| 003 | `docker build` with the same Containerfile | No image: a second committed package lock at Pyodide's versions, with an integrity check. The user must accept the version differences |
| 004 | Drop `--userns`, `--http-proxy`, and `--read-only-tmpfs`; on Linux pass the host user with `--user`; blank out proxy variables explicitly | Deno starts with `--no-prompt`, `--cached-only`, read access to the three input folders, and write access to output only |
| 005 | No `--timeout` backstop, so start-up cleanup is the only one | Existing process-tree kill applies. Memory uses V8's `--wasm-max-mem-pages`, which must be confirmed in Deno |
| 006, 007 | Wording names Docker | Wording says "restricted" without "container" |
| 008, 009 | Unchanged | Unchanged. TASK-008 must also attack through Python's `js` module |

### 1.2 Deviations and open items

- **DEVIATION — "the rest of the pipeline is unchanged".** `PythonRunner` does stay at three methods, but seven places outside it assume Python runs on the host:
  1. `ScriptRunService.run` calls `verifyLauncher(paths.envDir, …)` itself.
  2. `ProcessRunner` stops a run by killing the process tree, which would end only the Podman client and leave the container running.
  3. `UvRuntimeProbe` puts the host's `process.platform` in the runtime fingerprint. On Linux, restricted and unrestricted runs would then share a fingerprint, and an approval for one would cover the other.
  4. `CompatibilityService` reads `getReady('script')`, which cannot tell the two runtimes apart.
  5. Warnings are fixed sentences saying the code runs with the application's access: `RUN_INTENT_CAVEATS`, `describeRuntimeCapabilities`, and `describeArtifactSafety`.
  6. `CodeGenerationRunStrategy` tells the agent to write Python for the host's operating system. On Windows the code would now run on Linux.
  7. Four messages blame missing uv or Python: `runtimeUnavailable` in `generation-lifecycle.ts`, the refusal text in core's `generation/attempt.ts`, `ScriptRunService.verdict`, and `runTestCheck`.

  TASK-004 to TASK-007 change exactly these.
- **FINDING — tests are less limited than scripts today.** `UvPythonRunner.run` applies the launcher's memory and file limits, and the output watchdog, only when the first argument ends in `.py`. pytest runs get a time limit only. The restricted runner applies every limit to both.
- **CONFLICT WITH MEMORY.** Memory says the app "runs fine without Docker using just Node.js + Python/uv", that Windows has no memory cap, and that generated code runs unisolated. Each becomes untrue for the default mode. §6 lists the entries to update after implementation.
- **KEPT ON THE HOST.** ruff and bandit read generated code and never run it, so they stay in `verify-env/`. `uv` therefore remains a prerequisite.
- **OPEN — proving Windows and macOS.** GitHub's hosted arm64 macOS runners [do not support nested virtualization](https://docs.github.com/en/actions/reference/runners/github-hosted-runners), so Podman's machine cannot run there. The hosted Windows image includes WSL 2, but whether a Podman machine starts on it is unproven; TASK-001 finds out. Where CI cannot run the suite, a recorded run on a real computer is the evidence, and stage 3 is not met without one for Windows.
- **RESIDUAL RISK, stated to people.** A flaw in Podman, the Linux kernel, or the virtual machine could still let code out. On Windows, Podman's WSL machine can itself see the Windows drives, so escaping the container would reach them. No wording may claim more than this.

## 2. Data Model (Granular)

`.spec-lite/data_model.md` is the authority and includes these changes. No new tables.

### Entities & Attributes

- **runtime_environment** (existing), new columns:
  - `runner` (text) — `restricted` or `unrestricted`. NOT NULL, DEFAULT `'unrestricted'`. Rows of kind `verify` always hold the default, because checkers run on the host.
  - `image_id` (text) — the full `sha256:` id of the built image. NULL for host environments.
  - For a restricted row, existing columns mean: `spec_digest`, the image recipe digest (TASK-003); `lock_digest`, the script `uv.lock`; `platform`, `linux`; `launcher_digest`, the launcher copied into the image.
- **script_run** (existing), new column:
  - `runner` (text) — how this run was executed: `restricted` or `unrestricted`. NOT NULL, DEFAULT `'unrestricted'`, which is true of every run made before this feature.

`RuntimeDetail` (stored as JSON in `verification_run.runtime_detail` and saved-task revisions) gains an optional `container` field holding the image recipe digest. It is **omitted**, not null, for unrestricted runs, so every existing fingerprint stays the same.

### Relationships

Unchanged. `script_run` stays 1:1 with `execution`; `runtime_environment` belongs to the installation, not to a task.

### Indexes & Constraints

- The unique index `runtime_environment_scope` (kind, spec, lock, platform, arch) stays. A restricted row cannot collide with a host row, because its spec digest also covers the Containerfile.
- No CHECK on the new columns. Adding one makes drizzle rebuild `script_run`, which has dependent `artifact` rows (see memory's rebuild rule). The repositories validate values against `RUNNER_MODES` instead.
- The generated migration must contain only `ALTER TABLE … ADD COLUMN`. Its number is whatever is next at implementation time.

## 3. Files

**Core (`packages/core/src/`)**

- `execution/runner-mode.ts` — new: `RUNNER_MODES`, `RunnerMode`, `RESTRICTED_STATES`, `describeRestrictedState`
- `execution/runtime-environment.ts` — `describeRuntimeCapabilities(platform, mode)`
- `verification/runtime-fingerprint.ts` — optional `container`
- `verification/run-intent.ts` — `runIntentCaveats(mode)` replaces the `RUN_INTENT_CAVEATS` constant
- `generation/attempt.ts` — refusal text by mode
- `artifacts/artifact-safety.ts` — `describeArtifactSafety(renderMode, mode)`
- `contracts/runtime-api.ts`, `contracts/artifact-api.ts`, `contracts/verification-api.ts` — runner fields
- `errors/error-codes.ts`, `errors/runtime-errors.ts` — `RESTRICTED_RUNNER_UNAVAILABLE`

**Server (`packages/server/`)**

- `runtime/restricted/Containerfile`, `runtime/restricted/self_check.py`, `runtime/restricted/courier.py` — new, committed
- `src/execution/podman-engine.ts` — new: every Podman argument vector and the engine state
- `src/execution/restricted-provisioner.ts` — new: builds and checks the image
- `src/execution/container-python-runner.ts` — new: the restricted `PythonRunner`
- `src/execution/dependency-policy.ts` — base image, uv image, and minimum Podman versions
- `src/execution/process-runner.ts`, `script-run-service.ts`, `runtime-provisioner.ts` — stop hook and runtime seam
- `src/generation/generation-lifecycle.ts`, `code-generation-run-strategy.ts`, `src/verification/checks/test-check.ts` — platform and messages
- `src/verification/runtime-probe.ts`, `run-intent-service.ts`, `verification-stack.ts`; `src/reuse/compatibility-service.ts`
- `src/db/schema.ts`, `drizzle/<next>`, `src/db/repositories/runtime-environment-repository.ts`, `script-run-repository.ts`
- `src/config/env.ts`, `src/preflight/doctor.ts`, `src/routes/runtime-route.ts`, `src/index.ts`

**Web (`packages/web/src/`)**

- `components/runtime/runtime-panel.tsx`, `components/runtime/runner-notice.tsx` (new), `components/verification/run-intent-panel.tsx`, `components/artifacts/artifact-frame.tsx`, `routes/index.tsx`

**Tests** — mirrored under each package's `src/__tests__/`, plus `packages/server/src/__tests__/live-restricted-runner.test.ts` and `support/podman-fakes.ts`.

**CI** — `.github/workflows/live-python-runtime.yml`

## 4. Dependencies

- **Data model step (plan §2)**: done on 2026-12-30. `.spec-lite/data_model.md` is the authority for the schema and includes this spec's §2.
- **FEAT-101 to FEAT-113**: implemented. This feature builds on FEAT-107's gate and FEAT-108's runtime.
- **FEAT-118** (per the plan): its source check runs before every `PythonRunner.run` of generated code. It stays in front of this runner, unchanged. If its setup notice and approval reminder exist, TASK-007 makes them follow the runner mode. If they do not exist, there is nothing to change.
- **FEAT-114** (per the plan): if `.gitattributes` exists, add `packages/server/runtime/restricted/**` as LF, because those bytes are digested. If its separate failure codes exist, keep them.
- **FEAT-121 and FEAT-122** (per the plan) may give scripts extra values or a bundled map file. Extra environment values pass through. An extra **file** must be placed in the input folder or built into the image: the runner refuses any other host path (TASK-004), so a missed case fails loudly.
- **FEAT-115** is not needed. When packaging happens, `runtime/restricted/` must be included.
- **Outside the app**: Podman 6.0 or later on Windows and macOS. On Linux, 4.9.3 or later (the version on GitHub's Ubuntu 24.04 image) with cgroups v2.

## 5. Implementation Tasks

> Until TASK-009, `AUTOMATE_RUNNER` defaults to `unrestricted`, so every earlier task can merge without changing behavior for anyone.

### TASK-001: Prove Podman on a real Windows computer (time box: 2 working days)

- [ ] **Implementation**: On Windows 11, starting without Podman, write the draft `Containerfile` and the `create`/`start` argument vector from TASK-003 and TASK-004, then drive them from a throwaway script outside the product code. Run the hostile scripts only against canary files and a listener created for the test. Record every result in the table at the end of this task. Repeat the build, containment, and limit rows on Linux in CI, and try the hosted Windows runner once. **Pass** means all of these hold:
  1. **Install**: Podman reaches a working state with no more than one administrator prompt and one restart. Record the steps, download size, and disk use.
  2. **Packages**: the image builds from the committed lock, and the versions inside equal `SCRIPT_DEPENDENCY_SET` and `PINNED_PYTHON_VERSION`. Dates with named time zones work.
  3. **Containment**: every attempt listed in TASK-008 fails, and each one's control succeeds.
  4. **Limits**: with a 512 MiB limit, a script that allocates 1 GiB is stopped and Podman reports it as out of memory. A cancelled run's container is gone within 10 seconds.
  5. **Speed**: a warm `python -c pass` takes 3 seconds or less (median of 10). A 50 MB CSV summary with a chart, and reading an XLSX at the upload limit, each take no more than 1.5 times the current runner's time plus that start-up.
  6. **Files**: input and output work for a data root with spaces, with non-English letters, and on a second drive. The app can rename and delete what the script wrote.
  7. **Privacy and recovery**: `--log-driver none` still streams output to the app and leaves none in Podman's logs. After a computer restart, the app can tell "stopped" from "not installed" and can start Podman without a question appearing.

  **If it fails**: rows 3 or 4 fail for a Podman-specific reason, or rows 1, 5, 6, or 7 fail → repeat the failed rows with Docker inside the same time box. If Docker fails too, stop and ask the user, presenting Pyodide under Deno and its costs from §1.1. Do not start TASK-002 on a failed proof.
- [ ] **Unit Tests**: None; this task ships no product code. The hostile scripts and their controls are kept as fixtures for TASK-008.
- [ ] **Documentation Update**: Fill in the results table below and correct §1.1 where a measurement disagrees with it. Any flag that needed changing is corrected in TASK-004's list.
- **Verify**: The table has a measured value and pass or fail for all seven rows on Windows and rows 2 to 4 on Linux, and names the chosen engine and version.

| # | Windows 11 | Linux (CI) | Result |
| --- | --- | --- | --- |
| 1 Install | Podman 6.2.1, per-user MSI (29 MB): 4 s, no administrator prompt, no restart. Machine created and started in 46 s (304 MB download). WSL 3.0.5 was **already on**, so turning WSL on was not measured. Disk: about 3 GB for the machine plus 1.2 GB of Podman's caches, on C: by default | n/a | Pass, with WSL already on |
| 2 Packages | Image builds from the committed lock in 53 s, 452 MB. Python 3.14.6 and all eight pins match. `America/New_York` and `Asia/Kolkata` dates are right | Not run | Pass on Windows |
| 3 Containment | Every attack is blocked and its control succeeds: canary, search, writes, key, proxy password, user name and host paths, TCP, UDP, `host.containers.internal`, name lookup, Podman's socket, process limit, running from `/tmp` | Not run | Pass on Windows, with the copy design. **Failed with shared folders**; see below |
| 4 Limits | 1 GiB under a 512 MiB limit: exit 137, out-of-memory flag true. File size, total size, and file count each stop the script, and nothing is copied out. Cancel: 1.8 s alone, 3.5 s with 16 containers, 7.8 s with more | Not run | Pass on Windows |
| 5 Speed | Copy design. `python -c pass`, median of 10: 2.2 s until the script is done, 4.4 s with all clean-up. 50 MB CSV and chart: 9.4 s against 4.0 s (medians of 3; allowed 10.4 s). 49.8 MiB XLSX: 39.9 s against 34.7 s (one run) | n/a | Pass |
| 6 Files | Spaces, non-English letters, and drive E: work; the app renames and deletes the results. A comma in the path is refused, as expected. A link in the output folder is seen by Node as a link | n/a | Pass |
| 7 Privacy, recovery | `--log-driver none` streams both outputs and keeps none. No machine, stopped, and running are told apart; a stopped machine starts in 5 s with no question. **A computer restart was not done** | n/a | Incomplete |

Measured on 2027-01-01 (Windows 11 build 26300, 16 GB). The scripts are in `proof/`. Engine: **Podman 6.2.1**. TASK-001 stays open until rows 2 to 4 have run on Linux and row 7 has survived a computer restart.

**DECISION (user, 2027-01-01): copy files in and out; share no folder.** Linux lists the source of every shared (bind-mounted) folder in `/proc/self/mountinfo`, so a script could read the Windows user name and the path of its run folder. Masking that file hides it from the first process only. With Podman volumes the list shows only the virtual machine's own paths. A **courier** container running only Auto-Mate's code (`proof/courier.py`) fills the volumes over its standard input, watches the output, and returns it. Copying 50 MB in takes 1.7 s.

**For later tasks.** `podman --timeout` reports exit code -1 (4294967295 on Windows), not a normal code. TCP and UDP controls need a listener container, because containers could not reach a listener on Windows. Podman's own folder can exist before any machine does.

### TASK-002: Show whether restricted running is possible on this computer

- [ ] **Implementation**:
  - Add `PodmanEngine.inspect(signal)` over the existing `ProcessRunner`, using `podman version`, `podman machine list` (Windows and macOS), and `podman info`, all as JSON. It returns one of `RESTRICTED_STATES`: `not_installed`, `unsupported`, `not_set_up` (no machine), `stopped`, or `available`, plus the version, total memory, and connection name.
  - `unsupported` covers a version below the minimum, cgroups v1, a rootful Linux connection, and missing `memory` or `pids` controllers.
  - On Windows and macOS, use the machine marked default and pass its name with `--connection` on every later command, so changing Podman's default cannot redirect Auto-Mate.
  - `describeRestrictedState(state, platform)` in core is the only source of the text: one plain sentence and one next step per state.
  - `GET /api/runtime` adds `runner: { mode, state, engineVersion, message, nextStep }`. Settings shows it. `pnpm doctor` adds a **Podman** row as a warning, never fatal.
- [ ] **Unit Tests**:
  - Happy: recorded JSON for a running Windows machine and for rootless Linux gives `available` with the right connection and memory.
  - Edge: no machine; machine stopped; two machines with a non-default one running; version exactly at and just below the minimum; cgroups v1; missing memory controller.
  - Error: missing executable gives `not_installed` (`fakeSpawn` with `error`); malformed JSON or a timeout gives `unsupported` with a general message and never throws; no path, user name, or raw Podman text reaches the response.
  - Route response matches its schema; doctor stays `ok` without Podman; every state has text for all three platforms.
- [ ] **Documentation Update**: Invoke **Document** update mode for the Python runtime feature page and quickstart prerequisites.
- **Verify**: With Podman absent, stopped, and running, Settings and `pnpm doctor` show three different, correct messages. The server suite starts no real process.

### TASK-003: Prepare the restricted environment from the committed lock

- [ ] **Implementation**:
  - `runtime/restricted/Containerfile`: a build stage with the official uv image runs `uv sync --locked` with compiled bytecode from `script-env/`'s manifests. The final stage is `docker.io/library/python:3.14.6-slim-trixie` with the environment, the launcher, the map helper, `courier.py`, and `self_check.py`, all owned by root, with `/work`, `/input`, and `/output` owned by the run user, and a non-root default user. Both images are pinned **by digest** in `dependency-policy.ts`, and a test keeps the Containerfile equal to the policy. No uv or shell download is left in the final image.
  - `RestrictedProvisioner` implements the calls the pipeline uses for `script` and passes `verify` to the existing `RuntimeProvisioner`. The recipe digest covers the Containerfile, both manifests, `.python-version`, the launcher, the map helper, `courier.py`, and `self_check.py`. An unchanged recipe with an existing image and a `ready` row does nothing.
  - Preparation starts a stopped machine (`podman machine start --update-connection=false`), then builds. It creates a machine only when the person pressed **Set up** (`POST /api/runtime/prepare`); start-up preparation stops at `not_set_up` instead of silently creating a virtual machine.
  - **Self-check before `ready`**: run `self_check.py` with TASK-004's exact flags. It reports user id, network interfaces, mounts, writable locations, the memory and process limits it can see, proxy variables, and package versions. Any difference from what was asked for settles the row `failed` and the runtime is not used.
  - Store the image id and always run by that id with `--pull never`. After success, remove older Auto-Mate images, best effort.
  - Keep one in-flight preparation, the last-waiter cancellation, and the 30-minute limit from `RuntimeProvisioner`; share that code rather than copying it.
- [ ] **Unit Tests**:
  - Happy: build, self-check, and a `ready` row with `runner = 'restricted'`, image id, `linux`, and packages; a second call starts nothing.
  - Edge: changing any one recipe file rebuilds; image deleted outside the app rebuilds; two callers share one build; start-up preparation never runs `machine init`, and the button does.
  - Error: each self-check difference (an extra network interface, an extra mount, wrong user, missing memory limit, writable root) gives `failed` with a plain reason; build failure, timeout, and cancellation settle the row.
  - Migration test: existing rows survive and read as `unrestricted`; the SQL contains no `DROP TABLE`.
- [ ] **Documentation Update**: Invoke **Document** update mode for runtime maintenance (updating the two image digests, including for security fixes) and the Python runtime page.
- **Verify**: `AUTOMATE_LIVE_CONTAINER=1 pnpm --filter @automate/server test live-restricted-runner -t prepare` builds the image, and the stored package list equals the pins. Pressing **Prepare now** twice builds once.
- **Depends on**: TASK-001, TASK-002

### TASK-004: Run generated tests and approved scripts in the container

- [ ] **Implementation**:
  - `ContainerPythonRunner` implements `PythonRunner` unchanged. It uses `podman create`, awaits it, then `podman start --attach`. Creating first means a cancel can never race with a container that does not exist yet, and separates Podman's own errors from the script's exit code.
  - `PodmanEngine.createArgs` is the only builder of these flags: a unique `--name`; `--label` with a short digest of the data root; `--network none`; `--read-only`; `--read-only-tmpfs=false`; `--tmpfs /tmp` (1 GiB, `noexec,nosuid,nodev`); `--cap-drop all`; `--security-opt no-new-privileges`; `--pids-limit 256`; `--memory` and an equal `--memory-swap`; `--http-proxy=false`; `--log-driver none`; `--pull never`; `--timeout` 30 seconds above the run's own limit; a non-root user, with `--userns keep-id` on Linux.
  - **No host folder is mounted in any container.** Three volumes per run: `/work` and `/input` read-only and `/output` writable for the script. The two variables are rewritten to the container paths. A `-c` probe gets no volumes.
  - A courier container (TASK-003's `courier.py`, same restrictions, 256 MiB, 32 processes) holds the same volumes with `/output` read-only. It never runs generated code. It receives `workingDir` and `AUTOMATE_INPUT_DIR`, and after the script's container is removed returns the output: one JSON header line per file, then its bytes.
  - Treat everything the courier returns as untrusted: accept only relative names without `..`, `:`, a backslash, or a Windows reserved name; never write outside `AUTOMATE_OUTPUT_DIR`; count bytes and files again. Links and special files are never copied; they are counted as unregistered.
  - Each copied source must be a real directory strictly inside `runsDir` or `scriptsDir`, with no link in its path. Any other environment value that is an absolute path is refused.
  - Only `request.env` and the fixed Python settings from `UvPythonRunner.childEnv` enter the container. No host variable does. Set `HOME` and `MPLCONFIGDIR` under `/tmp`.
  - Reuse the current argument rules: pytest, `-c`, and a `.py` entrypoint through the launcher; anything else throws `NonPythonEntrypointError`.
  - Replace `ScriptRunService`'s own launcher check with `assertRunnable()` on the provisioner: the host provisioner checks the launcher digest, and the restricted one checks readiness. It still happens before `openGated`.
  - Add `AUTOMATE_RUNNER` (`restricted` or `unrestricted`) to `getRuntimeConfig`, and one factory in `index.ts` that returns the matching runner and provisioner. When restricted mode is not ready, throw `RESTRICTED_RUNNER_UNAVAILABLE`. **Never fall back to the unrestricted runner.**
  - Pass `linux` as the platform to `CodeGenerationRunStrategy` in restricted mode, so the agent writes for where the code runs.
  - In the four places that blame missing uv or Python (§1.2, item 7), show the active runner's own reason. Installing uv would not help here.
- [ ] **Unit Tests**:
  - Happy: exact argument vector for pytest, a script, and `-c` on Windows, macOS, and Linux; output and exit code pass through; `workingDir`, input, and output from all three real callers map correctly.
  - Edge: paths with spaces, non-English letters, and a second Windows drive; as-of variables pass through; a script that exits 125 is a script failure, not an engine failure.
  - Error: a source equal to the data root, `pi/`, `data/`, or reached through a link is refused before any process starts; an unknown host path in `env` is refused; `create` failing gives `RESTRICTED_RUNNER_UNAVAILABLE`; an invalid `AUTOMATE_RUNNER` is a configuration error.
  - Security: with a fake key, a proxy password, and `AUTOMATE_HOME` in the server's environment, none appears in any argument. A source scan finds no second place that builds `podman create` arguments.
  - The agent's instructions name Linux in restricted mode and the host otherwise; each of the four messages names Podman's state in restricted mode and is unchanged otherwise.
  - The three-method type test for `PythonRunner` passes unedited, and the existing script-run and generation suites pass with `AUTOMATE_RUNNER=unrestricted`.
- [ ] **Documentation Update**: Invoke **Document** update mode for the architecture page and server README.
- **Verify**: With `AUTOMATE_RUNNER=restricted`, attach a CSV in the browser, approve, and reach the result review; `podman ps -a` then lists no Auto-Mate container.
- **Depends on**: TASK-003

### TASK-005: Stop runs and enforce limits on every platform

- [ ] **Implementation**:
  - `ProcessRequest` gains an optional `stop()`. On timeout, cancel, or an output breach, `ProcessRunner` calls it (`podman kill`), and falls back to the process-tree kill if the client has not closed within an injectable 5 seconds.
  - After every run, in `finally`: read `podman inspect` for the exit code and out-of-memory flag, then `podman rm --force --ignore`. The runner returns only once the container is confirmed gone, because the courier copies the output next. The courier and the three volumes are then removed too. If removal cannot be confirmed, return `errored` with exit code null and log an error.
  - Out of memory becomes `limitBreached: 'memory'` and `failed`, on every platform. Set the launcher's address-space limit to 0 here, since the container limit measures real memory; keep its file-size limit.
  - The effective memory limit is the smaller of `AUTOMATE_SCRIPT_MEMORY_LIMIT_BYTES` and 75% of the memory Podman reports. In restricted mode, `0` means that 75%, not "no limit".
  - The courier watches `/output` whenever `AUTOMATE_OUTPUT_DIR` is given, so test runs are covered too. It reports a breach, the app kills the script, and nothing is copied out. It checks once more after the script ends.
  - At start-up, before reconciliation starts any work, remove containers and volumes carrying this data root's label. Another installation's containers are never touched.
- [ ] **Unit Tests** (injected clock, grace period, and watch interval):
  - Happy: timeout, cancel, and each output breach call `stop` once, then inspect and remove, in that order; the out-of-memory flag gives `memory`.
  - Edge: cancelled before `create`, between `create` and `start`, and after exit; exit 137 without the flag is an ordinary failure; configured limit above and below 75%, and 0; start-up cleanup with none, two, and a foreign label.
  - Error: `kill` fails and the fallback fires; the client hangs; removal fails, so nothing is registered from the output folder; Podman disappears mid-run.
  - `script_run.limit_breached` stores `memory` with status `failed`, satisfying the existing CHECK.
- [ ] **Documentation Update**: Invoke **Document** update mode for run limits.
- **Verify**: On Windows, the live suite's memory script ends as `SCRIPT_LIMIT_EXCEEDED` with the memory sentence, **Cancel** ends a sleeping script and its child process, and killing the server mid-run leaves no container after the next start.
- **Depends on**: TASK-004

### TASK-006: Bind checks, approvals, and saved tasks to how the code ran

- [ ] **Implementation**:
  - Add the optional `container` field to `RuntimeDetail`, its normalizer, and the fingerprint. The probe reports `linux` and the recipe digest in restricted mode. `describeRuntimeChange` says in plain words when code moved into or out of the restricted container, or when the container setup changed; `describeRuntime` names it.
  - `ScriptRunRepository.openGated` stores `runner`; the run record API returns it.
  - `RuntimeEnvironmentRepository.getReady` and `getLatest` take the runner mode as a required argument. `CompatibilityService` asks for the active mode.
  - No special handling is needed for work in flight: a run waiting at approval when the mode changes gets a new fingerprint, so `ApprovalService` already returns it to verification.
- [ ] **Unit Tests**:
  - Happy: a restricted run stores its runner and a fingerprint that differs from an unrestricted one with identical packages on Linux.
  - Edge: fingerprints for existing `RuntimeDetail` values are byte-identical to today's (fixed expected hashes); a run from before the migration reads as unrestricted; a saved task from before this feature verifies again and runs after approval.
  - Error: approve under one mode, switch, restart, then press **Run it** → `reverify`, no `script_run` row, no container; an approval whose fingerprint is stale is refused by `openGated`; a repository rejects an unknown runner value.
  - Both runtimes `ready` at once: each lookup returns its own row.
- [ ] **Documentation Update**: Invoke **Document** update mode for the verification gate and saved tasks.
- **Verify**: `pnpm test` passes with a saved revision created before the migration rerunning to `awaiting_review` in restricted mode.
- **Depends on**: TASK-004

### TASK-007: Tell people the truth for each mode

- [ ] **Implementation**:
  - `runIntentCaveats(mode)`: the synthetic-data sentence is the same in both. Unrestricted keeps today's other two word for word. Restricted replaces them with: "This code runs in a restricted container. It can read a copy of your file and write to its own output folder. It has no network connection, and its memory and time are limited." and "A flaw in the container software could still let code out, so run only tasks you asked for."
  - The mode shown at the gate comes from the stored verification runtime, not from current settings, so the intent is still built from stored rows only.
  - `describeRuntimeCapabilities(platform, mode)` states the enforced memory limit on every platform in restricted mode and keeps the Windows gap sentence for unrestricted mode.
  - `describeArtifactSafety(renderMode, mode)`: the sentence about the script that made a report follows that run's stored `runner`, so old results keep the old warning. `ArtifactView` gains `runner`.
  - Settings shows a permanent **Unrestricted (developer option)** label with its warning in that mode. The gate shows the same label.
  - If FEAT-118's setup notice and approval reminder exist, they choose their text by mode from the same core module.
- [ ] **Unit Tests**:
  - Happy: exact sentences for both modes and all platforms; the gate, Settings, and report frame render them word for word.
  - Edge: a report from an old run under restricted mode keeps the unrestricted sentence; the intent digest differs between modes.
  - Error: an unknown mode is a type error and has no default branch; restricted wording never says "safe", "secure", "cannot escape", or "fully".
  - Documentation tests check both modes' sentences (`runtime-docs.test.ts` and the three `docs-examples.test.ts` files that assert the old text).
- [ ] **Documentation Update**: Invoke **Document** update mode for the verification gate, results, and Python runtime pages.
- **Verify**: In the browser, open the gate, Settings, and a report preview in each mode; each states the right thing, in light and dark mode, and a screen reader reads the developer-option label.
- **Depends on**: TASK-006

### TASK-008: Prove containment automatically

- [ ] **Implementation**: `live-restricted-runner.test.ts`, skipped unless `AUTOMATE_LIVE_CONTAINER=1`, runs hostile scripts through the real services (`createVerificationHarness` with the real restricted runner), both as pytest tests and as the approved script. The temporary data root holds a canary file, a fake AI key in `pi/auth.json`, a real database, and another task's upload. Each attempt has a **control** that succeeds without the restriction, so a broken attack cannot pass as containment. Attempts:
  - **Files**: read the canary, key, database, and another task's upload by host path and by searching every mounted path; write to `/work`, `/input`, and the root; put a link in the output folder that points at the canary.
  - **Secrets**: list all environment variables and `/proc` for the key, proxy password, user name, and host paths.
  - **Network**: TCP and UDP to a listener on the host's network address and on `host.containers.internal`; the app's own port; a name lookup; Podman's socket.
  - **Limits**: allocate past the memory limit; start processes until refused; ignore termination and outlive the time limit; leave a background child; exceed file size, total size, and file count.
  - Add an Ubuntu job to `live-python-runtime.yml`, triggered by the new files, and a Windows job if TASK-001 showed that it works. Where CI cannot run it, release notes record the date, OS, Podman version, and result of a manual run.
- [ ] **Unit Tests**: This task is the test. Also assert that the suite fails when a restriction is removed: run one attempt each with the network enabled, an extra mount, and no memory limit, and require the attempt to succeed. Registering a link in the output folder is refused and counted as unregistered.
- [ ] **Documentation Update**: Invoke **Document** update mode for runtime maintenance: how to run the suite and what it does not prove.
- **Verify**: The Ubuntu job passes, and a run on a Windows 11 computer passes with its result recorded in TASK-001's table.
- **Depends on**: TASK-005, TASK-006

### TASK-009: Make restricted the default

- [ ] **Implementation**:
  - Change the `AUTOMATE_RUNNER` default to `restricted`. Do this only after TASK-008 passes on Windows and Linux.
  - Without Podman, the app still starts and every existing task, result, and saved task can be viewed. `runner-notice.tsx` on **New task** and on the saved-task run page says that AI-written code cannot run yet and links to Settings, so nobody pays for an AI request that cannot finish. `run_tests` already turns the error into its `runtime_unavailable` refusal.
  - Settings offers **Set up** for `not_set_up` and `stopped`, and Podman's installation page for `not_installed`. Use a ref guard on the button, per memory.
  - Stop preparing the host script environment in restricted mode; `verify` is still prepared.
  - Update every statement that generated code always runs unisolated: README, `docs/`, package READMEs, and the source comments naming D03. Keep the statements for the developer option. `check-doc-error-codes.mjs` still applies: say "restricted container" and never claim a sandbox or security boundary.
  - Tick the three TODO items this closes: filesystem sandboxing, no memory limit on Windows, and outbound network access.
- [ ] **Unit Tests**:
  - Happy: an empty environment selects restricted; a full run with fake Podman reaches `awaiting_review`.
  - Edge: `unrestricted` works without Podman and shows its label; the notice clears once the state is `available` and the runtime is ready; double-clicking **Set up** sends one request.
  - Error: with Podman absent, **no process other than Podman's own probes and the checkers starts**, across agent tests, verification, an approved script, and a saved-task rerun; the message contains no path or command output.
- [ ] **Documentation Update**: Invoke **Document** update mode for the quickstart, usage, run limits, and README, and add the CHANGELOG entry, including what people upgrading must install.
- **Verify**: On Windows, with a clean data root and no `AUTOMATE_RUNNER`: open the app without Podman and see the notice; install Podman, press **Set up**, attach a CSV, approve, accept the result, save the task, and rerun it on a second file. Then `pnpm lint`, `pnpm typecheck`, and `pnpm test` pass. No new browser test: this completes no Key Journey of its own.
- **Depends on**: TASK-007, TASK-008

## 6. Cross-Cutting Concerns

- **Auth**: No change. `POST /api/runtime/prepare` keeps its origin check. The container never receives the AI key, Podman's socket, or a route to the local API.
- **Error Handling**: One new code, `RESTRICTED_RUNNER_UNAVAILABLE`, worded by state. Build problems use `RUNTIME_PREPARE_FAILED`, and limits use `SCRIPT_LIMIT_EXCEEDED`. Raw Podman messages can contain paths, so they never reach a response. Failing to restrict always stops the run.
- **Logging**: `info` for state changes, preparation time, and start-up cleanup counts; `warn` for a stop that needed the fallback; `error` for a container that could not be removed or a failed self-check, by check name. Never log Podman's raw output, arguments, host paths, code, or script output.
- **Security**: Test output is still untrusted and reaches the model only through the diagnostic filter. The preview frame, input copy, approval gate, and FEAT-118's check all stay.
- **Performance**: Each check and run adds a container start, and a fresh runtime probe adds another. TASK-001 sets the budget. The probe's memo is unchanged.
- **Memory entries to update afterwards** (through `/spec-memorize override`, not by this spec): Tech Stack (Python execution and Deployment), Resource limits (D14), the Windows memory gap, Test output is untrusted, "hygiene, not isolation", Developer-preview posture (D03), and the isolation wording rule. Each needs "in unrestricted mode", plus one new entry for the restricted mode and its residual risk.
