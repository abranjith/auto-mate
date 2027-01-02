import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LibraryCheckUnavailableError, LibraryRefusedError, computeRuntimeFingerprint, normalizeRuntimeDetail, PYTHON_INSTALL_TIMEOUT_MS, RUNTIME_PREPARE_TIMEOUT_MS, PythonRuntimeUnavailableError, RuntimeLockMismatchError, RuntimePrepareFailedError, type RuntimeKind, type RuntimeReadiness } from '@automate/core';
import { resolveWithin } from '../config/app-paths';
import { uvInstallHint } from '../preflight/doctor';
import { RuntimeEnvironmentRepository, type RuntimeEnvironmentRow, type ReadyRuntime, type RuntimeScope } from '../db/repositories/runtime-environment-repository';
import type { LibrarySet, LibrarySetRepository } from '../db/repositories/library-set-repository';
import { findStartupCode } from '../libraries/startup-code';
import { isNetworkFailure } from '../libraries/uv-answers';
import { LIBRARY_COMMANDS, LOCKED_COMMANDS, MAP_SUPPORT, PINNED_PYTHON_VERSION, libraryEnvironment, uvCommand } from './dependency-policy';
import { committedLauncherDigest, deployLauncher, verifyLauncher } from './launcher-deploy';
import { libraryFolderName, markUsed } from './library-folder';
import { ProcessRunner, type ProcessResult } from './process-runner';
import { deploySupport, verifySupport } from './support-deploy';

const RUNTIME_SOURCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../runtime');
const INSPECT_SCRIPT = 'import importlib.metadata as m, json, sys; print(json.dumps({"python": "%d.%d.%d" % sys.version_info[:3], "packages": sorted([[d.metadata["Name"], d.version] for d in m.distributions() if d.metadata["Name"]])}))';
const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const names = ['pyproject.toml', 'uv.lock', '.python-version'] as const;

export interface RuntimeProvisionerOptions {
  readonly scriptEnvDir: string;
  readonly verifyEnvDir: string;
  readonly environments: RuntimeEnvironmentRepository;
  /** Environments with added libraries (FEAT-123), one folder for each set. Absent where none can be added. */
  readonly libraries?: { readonly envsDir: string; readonly sets: Pick<LibrarySetRepository, 'getById'> };
  readonly processes?: ProcessRunner;
  readonly sourceDir?: string;
  readonly platform?: NodeJS.Platform;
  readonly arch?: string;
  readonly prepareTimeoutMs?: number;
  readonly pythonInstallTimeoutMs?: number;
}

type Prepared = { row: RuntimeEnvironmentRow; prepared: boolean };
/** One environment to prepare: a committed project, or a stored set of added libraries. */
interface Target { readonly kind: RuntimeKind; readonly set: LibrarySet | null; readonly dir: string; /** In the order of `names`. */ readonly files: readonly Buffer[] }

/** Prepares each environment once and stores its exact runtime facts. */
export class RuntimeProvisioner {
  private readonly processes: ProcessRunner;
  private readonly inFlight = new Map<string, { controller: AbortController; promise: Promise<Prepared>; waiters: number }>();

  /** Folders whose libraries are being compiled. */
  private readonly compiling = new Map<string, Promise<void>>();

  constructor(private readonly options: RuntimeProvisionerOptions) {
    this.processes = options.processes ?? new ProcessRunner({ platform: options.platform });
  }

  /**
   * Return the ready row, preparing only when manifests, venv, or stored scope differ.
   * @param librarySetId Added libraries to include; null for the committed environment.
   */
  ensureRuntime(kind: RuntimeKind, signal: AbortSignal, librarySetId: number | null = null): Promise<Prepared> {
    if (signal.aborted) return Promise.reject(new RuntimePrepareFailedError('cancelled preparation'));
    const key = `${kind}:${librarySetId ?? ''}`;
    let shared = this.inFlight.get(key);
    if (!shared) {
      const controller = new AbortController();
      shared = { controller, promise: this.prepare(kind, librarySetId, controller.signal).finally(() => this.inFlight.delete(key)), waiters: 0 };
      this.inFlight.set(key, shared);
    }
    shared.waiters += 1;
    return this.waitFor(shared, signal);
  }

  private waitFor(shared: NonNullable<ReturnType<typeof this.inFlight.get>>, signal: AbortSignal): Promise<Prepared> {
    return new Promise((resolve, reject) => {
      let finished = false;
      const settle = () => { if (finished) return false; finished = true; signal.removeEventListener('abort', abort); shared.waiters -= 1; return true; };
      const abort = () => {
        if (!settle()) return;
        const error = new RuntimePrepareFailedError('cancelled preparation');
        if (shared.waiters > 0) { reject(error); return; }
        shared.controller.abort();
        void shared.promise.then(() => reject(error), () => reject(error));
      };
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) { abort(); return; }
      shared.promise.then((value) => { if (settle()) resolve(value); }, (error: unknown) => { if (settle()) reject(error); });
    });
  }

  /** Read durable readiness and verify that the launcher and the map helper are the ones this version ships. */
  getReadiness(kind: RuntimeKind, librarySetId: number | null = null): RuntimeReadiness {
    const row = this.options.environments.getLatest(kind, librarySetId);
    if (!row) return { ready: false, environment: null, reason: `The ${kind} Python environment is not prepared.` };
    if (row.status !== 'ready') return { ready: false, environment: this.view(row), reason: row.failureReason ?? (row.status === 'preparing' ? 'Preparation is in progress.' : 'Preparation was cancelled.') };
    try {
      this.verifyFiles(this.target(kind, librarySetId), row);
      return { ready: true, environment: this.view(row), reason: null };
    } catch {
      return { ready: false, environment: this.view(row), reason: 'The Python environment files changed. Prepare the environment again.' };
    }
  }

  /** Compare what is on disk with what was prepared. @throws when anything is missing or different. */
  private verifyFiles({ kind, dir, files }: Target, row: RuntimeEnvironmentRow): void {
    const [spec, lock] = files;
    if (sha256(spec!) !== row.specDigest || sha256(lock!) !== row.lockDigest) throw new Error('manifest drift');
    if (sha256(readFileSync(path.join(dir, 'pyproject.toml'))) !== row.specDigest || sha256(readFileSync(path.join(dir, 'uv.lock'))) !== row.lockDigest) throw new Error('installed manifest drift');
    if (!existsSync(path.join(dir, '.venv'))) throw new Error('environment missing');
    if (kind !== 'script') return;
    verifyLauncher(dir, row.launcherDigest ?? '');
    if (row.launcherDigest !== committedLauncherDigest()) throw new Error('launcher out of date');
    if (!verifySupport(dir)) throw new Error('map helper missing or changed');
  }

  /** The stored launcher digest used for immediate pre-spawn integrity checking. */
  getLauncherDigest(librarySetId: number | null = null): string {
    return this.options.environments.getReady('script', librarySetId)?.launcherDigest ?? '';
  }

  /** The folder of the script environment with these added libraries. */
  scriptDirectory(librarySetId: number | null): string { return this.target('script', librarySetId).dir; }

  /** Probe uv's availability at the point of use. */
  async probeUv(signal: AbortSignal = new AbortController().signal): Promise<string> {
    const result = await this.uv(LOCKED_COMMANDS.probe(), 15_000, signal);
    if (result.spawnError || result.exitCode !== 0) throw new PythonRuntimeUnavailableError('uv', uvInstallHint(this.platform()));
    return result.stdout.trim().split(/\r?\n/)[0] ?? '';
  }

  /** Describe an environment. @throws RuntimePrepareFailedError when its set of added libraries is not stored. */
  private target(kind: RuntimeKind, librarySetId: number | null): Target {
    if (librarySetId === null) {
      const source = path.join(this.options.sourceDir ?? RUNTIME_SOURCE, kind === 'script' ? 'script-env' : 'verify-env');
      return { kind, set: null, dir: this.directory(kind), files: names.map((name) => readFileSync(path.join(source, name))) };
    }
    const set = this.options.libraries?.sets.getById(librarySetId);
    if (!set || !this.options.libraries) throw new RuntimePrepareFailedError('loading the added libraries');
    return { kind, set, dir: resolveWithin(this.options.libraries.envsDir, libraryFolderName(set.digest)), files: [set.pyproject, set.lockText, `${PINNED_PYTHON_VERSION}\n`].map((text) => Buffer.from(text)) };
  }

  private async prepare(kind: RuntimeKind, librarySetId: number | null, signal: AbortSignal): Promise<Prepared> {
    const target = this.target(kind, librarySetId);
    const [spec, lock, pin] = target.files;
    if (pin?.toString().trim() !== PINNED_PYTHON_VERSION) throw new RuntimePrepareFailedError('the interpreter pin');
    const digest = { spec: sha256(spec!), lock: sha256(lock!) };
    const old = this.options.environments.getReady(kind, librarySetId);
    const same = old?.specDigest === digest.spec && old.lockDigest === digest.lock && old.pythonVersion === PINNED_PYTHON_VERSION;
    const copied = names.every((name, index) => existsSync(path.join(target.dir, name)) && sha256(readFileSync(path.join(target.dir, name))) === sha256(target.files[index]!));
    if (same && copied && existsSync(path.join(target.dir, '.venv')) && this.getReadiness(kind, librarySetId).ready) { if (target.set) markUsed(target.dir); return { row: old, prepared: false }; }
    const started = performance.now();
    const uvVersion = await this.probeUv(signal);
    const scope: RuntimeScope = { kind, specDigest: digest.spec, lockDigest: digest.lock, pythonVersion: PINNED_PYTHON_VERSION, uvVersion, platform: this.platform(), arch: this.options.arch ?? process.arch, librarySetId };
    const row = this.options.environments.open(scope);
    try {
      const built = await this.build(target, scope, signal);
      const ready = this.options.environments.settleReady(row.id, { ...built, durationMs: Math.round(performance.now() - started) });
      if (target.set) this.compileLater(target.dir);
      return { row: ready, prepared: true };
    } catch (cause) {
      // An environment with added libraries is used only when all of it is there and checked.
      if (target.set) rmSync(target.dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      // Building a known set again and failing changes nothing about what it holds: the next start tries again.
      if (signal.aborted && !(target.set && old && same)) this.options.environments.settleAborted(row.id);
      else if (target.set && old && same) this.options.environments.restore(old);
      else this.options.environments.settleFailed(row.id, cause instanceof RuntimeLockMismatchError || cause instanceof LibraryRefusedError || cause instanceof LibraryCheckUnavailableError ? cause.message : 'Python environment preparation failed.');
      throw cause;
    }
  }

  /** Write the project, install it, read what was installed, and add the application's own files. */
  private async build(target: Target, scope: RuntimeScope, signal: AbortSignal): Promise<Pick<ReadyRuntime, 'fingerprint' | 'packages' | 'launcherDigest'>> {
    const { kind, dir, files, set } = target;
    mkdirSync(dir, { recursive: true });
    names.forEach((name, index) => writeFileSync(resolveWithin(dir, name), files[index]!));
    await this.ensurePython(signal);
    await this.sync(target, signal);
    const startup = set && findStartupCode(dir, this.platform());
    if (startup) throw new LibraryRefusedError('startup_code', startup);
    const details = await this.inspect(kind, dir, signal);
    const launcher = kind === 'script' ? deployLauncher(dir) : null;
    if (kind === 'script') deploySupport(dir);
    const fingerprint = computeRuntimeFingerprint(normalizeRuntimeDetail({ pythonVersion: details.python, uvVersion: scope.uvVersion, platform: scope.platform, arch: scope.arch, packages: details.packages }));
    return { fingerprint, packages: details.packages, launcherDigest: launcher?.digest ?? null };
  }

  /**
   * Compile added libraries once, so that each run starts sooner. They work
   * without it, so nothing waits for it and a failure is not a problem.
   */
  private compileLater(dir: string): void {
    const job = this.uv(LIBRARY_COMMANDS.compile(dir), this.options.prepareTimeoutMs ?? RUNTIME_PREPARE_TIMEOUT_MS, new AbortController().signal, dir, libraryEnvironment(process.env)).then(() => { this.compiling.delete(dir); });
    this.compiling.set(dir, job);
  }

  /** Resolves when no library is being compiled. A folder must not be removed before that. */
  async compiled(): Promise<void> { await Promise.all(this.compiling.values()); }

  /** Install exactly what the lock names. */
  private async sync({ dir, set }: Target, signal: AbortSignal): Promise<void> {
    const synced = await this.uv(set ? LIBRARY_COMMANDS.install(dir) : LOCKED_COMMANDS.prepare(dir), this.options.prepareTimeoutMs ?? RUNTIME_PREPARE_TIMEOUT_MS, signal, dir, set ? libraryEnvironment(process.env) : undefined);
    if (synced.aborted) throw new RuntimePrepareFailedError('cancelled preparation');
    if (synced.spawnError || synced.timedOut) throw new RuntimePrepareFailedError('package synchronization');
    if (synced.exitCode === 0) return;
    const detail = `${synced.stderr}\n${synced.stdout}`;
    if (set && isNetworkFailure(detail)) throw new LibraryCheckUnavailableError('PyPI');
    if (!set && /lockfile needs to be updated|lockfile.*(out.of.date|incompatible)|--locked|resolution.*(lock|fail)/i.test(detail)) throw new RuntimeLockMismatchError();
    throw new RuntimePrepareFailedError('package synchronization');
  }

  private async ensurePython(signal: AbortSignal): Promise<void> {
    const found = await this.uv(LOCKED_COMMANDS.findPython(PINNED_PYTHON_VERSION), 15_000, signal);
    if (found.exitCode === 0) return;
    const installed = await this.uv(LOCKED_COMMANDS.installPython(PINNED_PYTHON_VERSION), this.options.pythonInstallTimeoutMs ?? PYTHON_INSTALL_TIMEOUT_MS, signal);
    if (installed.exitCode !== 0 || installed.spawnError || installed.timedOut) throw new RuntimePrepareFailedError('the pinned interpreter download');
  }

  private async inspect(kind: RuntimeKind, dir: string, signal: AbortSignal): Promise<{ python: string; packages: { name: string; version: string }[] }> {
    const result = await this.uv(LOCKED_COMMANDS.inspect(dir, INSPECT_SCRIPT), 30_000, signal, dir);
    if (result.exitCode !== 0) throw new RuntimePrepareFailedError('interpreter inspection');
    const parsed = JSON.parse(result.stdout.trim()) as { python: string; packages: [string, string][] };
    if (parsed.python !== PINNED_PYTHON_VERSION) throw new RuntimePrepareFailedError(`interpreter inspection: expected ${PINNED_PYTHON_VERSION} but found ${parsed.python}`);
    return { python: parsed.python, packages: [...parsed.packages.map(([name, version]) => ({ name, version })), ...(kind === 'script' ? [MAP_SUPPORT] : [])] };
  }

  private uv(args: readonly string[], timeoutMs: number, signal: AbortSignal, cwd?: string, env?: NodeJS.ProcessEnv): Promise<ProcessResult> {
    return this.processes.run({ command: uvCommand(this.platform()), args, timeoutMs, signal, ...(cwd ? { cwd } : {}), ...(env ? { env } : {}) });
  }

  private directory(kind: RuntimeKind): string { return kind === 'script' ? this.options.scriptEnvDir : this.options.verifyEnvDir; }
  private platform(): NodeJS.Platform { return this.options.platform ?? process.platform; }

  private view(row: RuntimeEnvironmentRow): NonNullable<RuntimeReadiness['environment']> {
    const packages = row.packageJson ? JSON.parse(row.packageJson) as { name: string; version: string }[] : [];
    return { kind: row.kind as RuntimeKind, status: row.status as NonNullable<RuntimeReadiness['environment']>['status'], pythonVersion: row.pythonVersion, uvVersion: row.uvVersion, fingerprint: row.fingerprint, lockDigest: row.lockDigest.slice(0, 12), packageCount: packages.length, packages, preparedAt: row.preparedAt?.toISOString() ?? null, failureReason: row.failureReason };
  }
}
