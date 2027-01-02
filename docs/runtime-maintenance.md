# Maintaining the Python runtime

The server commits two Python projects under `packages/server/runtime/script-env/` and `packages/server/runtime/verify-env/`. Each has `pyproject.toml`, `uv.lock`, and `.python-version`. The exact direct pins and CPython 3.14.6 interpreter are defined in `packages/server/src/execution/dependency-policy.ts`. On startup or first use, the server copies the manifests into `env/` and `verify-env/` under `AUTOMATE_HOME` (default `~/.automate/`), installs the pinned interpreter through uv if needed, then runs `uv sync --locked`. The script environment receives a digest-checked launcher. A prepared status means the environment synced, the resolved Python and package versions were inspected, and its fingerprint was stored.

To change a pin, edit `dependency-policy.ts`, run `pnpm runtime:lock` at the repository root, and commit both projects' regenerated manifests. Check that every locked package has a wheel for Windows x64, macOS arm64, and Linux x64 before changing the interpreter line. Run `pnpm test`, then `AUTOMATE_LIVE_PYTHON=1 pnpm --filter @automate/server test live-runtime` on each platform. The live suite is configured in `.github/workflows/live-python-runtime.yml` for Windows, macOS, and Linux. That workflow also prepares the checker environment and proves that the real `ruff` and `bandit` ignore configuration files left by generated code. A new interpreter, package, uv version, platform, or architecture may change a runtime fingerprint and require a new verification before an approved script runs.

## The map helper and its outline

`packages/server/runtime/support/` holds three committed files: `automate_map.py`, the helper generated scripts call to draw a map; `basemap.json.gz`, its outline; and `NATURAL-EARTH.md`, which records where the outline came from. Preparation copies the helper and the outline to `env/support/`, and a script run puts only that folder on `PYTHONPATH`. Readiness compares both copies, and the launcher, with the committed files. An environment with a missing or changed copy is repaired on next use without a download.

- **After changing either file**, raise `MAP_SUPPORT.version` in `dependency-policy.ts` and update the digests in `src/__tests__/execution/support-deploy.test.ts`, which fails until you do. The version is part of the runtime fingerprint, so code verified with the old helper is checked again before it runs.
- **To rebuild the outline**, run `pnpm basemap:build` at the repository root. It downloads nine Natural Earth files, refuses any whose SHA-256 differs from the one in `packages/server/scripts/build-basemap.mjs`, and writes the outline and `NATURAL-EARTH.md`. The same input always gives the same bytes. To move to a newer Natural Earth release, change the version and the nine checksums in that script.
- **To test the helper**, run `AUTOMATE_LIVE_PYTHON=1 pnpm --filter @automate/server test live-runtime-map`.

## Added libraries

`packages/server/src/libraries/` checks a library and builds an environment for it. [Adds other libraries](features/python-runtime-execution.md#adds-other-libraries) describes the four checks. For maintainers:

- **Versions are chosen with `uv lock` in a short-lived folder** under `~/.automate/envs/`. The project file pins every package of the committed `script-env` lock, so included versions never move. The settings are in a `uv.toml` passed with `--config-file`. Do not move them into `pyproject.toml`: with `--no-config`, uv 0.11.32 ignores `no-build` and `exclude-newer` there, and runs a library's setup code while it chooses versions.
- **The person's own uv settings are ignored**, except for where the cache and Python are kept and how to connect.
- **A set is stored in `library_set`** with its project file and lock, which is all it takes to build it again. Its folder is named after the first 16 characters of the set's digest, because Windows limits the length of a path.
- **Start-up code is read from disk before Python starts.** Two files are allowed by their exact text: uv's `_virtualenv.pth` and setuptools' `distutils-precedence.pth`. If a new setuptools changes its file, libraries that need setuptools are refused until `startup-code.ts` is updated.
- **Libraries are compiled in the background** after the environment is ready, so that later runs start sooner.
- **Upkeep runs at start and every hour** (`library-upkeep.ts`). It looks up sets of saved tasks at OSV when the last answer is a day old, and stores the answer in `library_set.warnings`. It also removes environments unused for 30 days, but never while a run is active, and folders left by a check that was cut off. The last use is the age of the `pyproject.toml` in the folder. The `library_set` row stays.
- **Deleting a folder under `~/.automate/envs/` is safe** while nothing runs. The next run that needs it builds it again from the stored lock.
- **The popular libraries** are listed in `packages/core/src/libraries/popular-libraries.ts`. Add a name only after reading about the project, and only its exact PyPI name.
- **After raising the included libraries**, run `AUTOMATE_LIVE_PYTHON=1 pnpm --filter @automate/server test live-libraries`. It needs the internet: it adds a real library and checks the real answers of PyPI, OSV, and uv.

## What the application does on a person's machine

The application never runs `uv lock` for its two committed projects, and never runs `uv add` or `uv pip install`, on a user's machine. A `RUNTIME_LOCK_MISMATCH` means the committed dependency declaration and lock disagree; it is a build issue for the maintainer. A person can retry a failed environment from Settings or `POST /api/runtime/prepare`, but retrying cannot repair a mismatched build. `GET /api/runtime` shows both environments' status and reason without absolute paths.

`--locked`, `--no-sync`, the exact interpreter pin, and `PYTHONSAFEPATH` prevent dependency drift or accidental launcher substitution. They do not limit generated code's file or network access. Linux has a hard address-space limit. **No memory limit is enforced on Windows.** **No memory limit is enforced on macOS.** See [Python run limits](runtime-limits.md) for each provisional control and [Python Runtime and Script Execution](features/python-runtime-execution.md) for the user flow.
