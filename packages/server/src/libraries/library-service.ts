// ---------------------------------------------------------------------------
// Checks a library and builds its environment (FEAT-123). It needs no AI and
// asks nothing: the tool decides what to ask, from the records this returns.
//
// `check` looks at known problems, origin, age, and ready-built files, for the
// requested libraries and everything they bring. Start-up code can only be
// seen once the files are on disk, so `RuntimeProvisioner` looks for that
// before it starts Python.
//
// It fails closed: an answer that is missing, slow, or malformed adds nothing.
// Library names and versions may be logged. Text from a service or uv may not.
// ---------------------------------------------------------------------------

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIBRARY_MIN_AGE_DAYS, LibraryCheckUnavailableError, LibraryRefusedError, PythonRuntimeUnavailableError, findMalicious, normalizeLibraryName, type LibraryRecord } from '@automate/core';
import type { Logger } from 'pino';
import type { LibrarySet, LibrarySetRepository, NewLibrarySet } from '../db/repositories/library-set-repository';
import { LIBRARY_COMMANDS, libraryEnvironment, uvCommand } from '../execution/dependency-policy';
import { ProcessRunner } from '../execution/process-runner';
import type { RuntimeProvisioner } from '../execution/runtime-provisioner';
import { uvInstallHint } from '../preflight/doctor';
import { librarySetDigest, renderLibraryProject, renderLibrarySettings } from './library-project';
import type { OsvClient } from './osv-client';
import type { PypiClient } from './pypi-client';
import { explainLockFailure } from './uv-answers';
import { readLock, withoutOptions, type LockedPackage } from './uv-lock';

const INCLUDED_LOCK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../runtime/script-env/uv.lock');
const CHOOSE_TIMEOUT_MS = 60_000;

export interface LibraryServiceDependencies {
  /** Where sets are built; versions are chosen in a short-lived folder inside it. */
  readonly envsDir: string;
  readonly sets: LibrarySetRepository;
  readonly provisioner: Pick<RuntimeProvisioner, 'ensureRuntime'>;
  readonly pypi: Pick<PypiClient, 'firstReleasedAt' | 'builtFrom'>;
  readonly osv: Pick<OsvClient, 'problems'>;
  readonly logger: Pick<Logger, 'info' | 'warn'>;
  readonly processes?: ProcessRunner;
  readonly platform?: NodeJS.Platform;
  readonly arch?: string;
  readonly now?: () => Date;
}

/** What a check found. Everything here passed; a problem is raised as an error instead. */
export interface CheckedLibraries {
  /** Requested names that come with Auto-Mate already. */
  readonly included: readonly string[];
  /** What to install, or null when everything asked for is included. */
  readonly plan: NewLibrarySet | null;
}

/** Checks libraries and builds the environment for an accepted set. */
export class LibraryService {
  private readonly processes: ProcessRunner;
  private readonly platform: NodeJS.Platform;
  private includedLibraries: readonly LockedPackage[] | null = null;

  constructor(private readonly deps: LibraryServiceDependencies) {
    this.platform = deps.platform ?? process.platform;
    this.processes = deps.processes ?? new ProcessRunner({ platform: this.platform });
  }

  /**
   * Check libraries without installing anything.
   * @param names Library names as the AI wrote them, including any the task already added.
   * @throws LibraryRefusedError when a check stops one; LibraryCheckUnavailableError when a service gave no usable answer; the signal's reason when cancelled.
   */
  async check(names: readonly string[], signal: AbortSignal): Promise<CheckedLibraries> {
    const wanted = [...new Set(names.map(requireName))].sort();
    const isIncluded = (name: string) => this.included().some((library) => library.name === name);
    const requested = wanted.filter((name) => !isIncluded(name));
    const included = wanted.filter(isIncluded);
    if (requested.length === 0) return { included, plan: null };
    const started = performance.now();
    const stop = new AbortController();
    const both = AbortSignal.any([signal, stop.signal]);
    const choosing = this.choose(requested, both);
    try {
      const [chosen, firstReleases] = await Promise.all([choosing, Promise.all(requested.map((name) => this.firstRelease(name, both)))]);
      const records = await this.inspect(chosen.added, new Map(requested.map((name, index) => [name, firstReleases[index]!])), both);
      this.deps.logger.info({ libraries: records.map(({ name, version }) => `${name} ${version}`), problemCount: records.flatMap(({ problems }) => problems).length, durationMs: Math.round(performance.now() - started) }, 'libraries checked');
      return { included, plan: { digest: librarySetDigest(chosen.pyproject, chosen.lockText), requested, pyproject: chosen.pyproject, lockText: chosen.lockText, records } };
    } catch (cause) {
      // One failed step cancels the others, and uv has to be gone before its folder is.
      stop.abort();
      await choosing.catch(() => undefined);
      signal.throwIfAborted();
      this.deps.logger.warn({ libraries: requested, code: (cause as { code?: string }).code, refusal: cause instanceof LibraryRefusedError ? cause.refusal : undefined }, 'libraries were not added');
      throw cause;
    }
  }

  /**
   * Store a checked set and build its environment, or reuse the one that is there.
   * @returns The stored set; its id is what code versions refer to.
   * @throws LibraryRefusedError when it brings start-up code, or the provisioner's errors. Nothing usable is left behind.
   */
  async install(plan: NewLibrarySet, signal: AbortSignal): Promise<LibrarySet> {
    const set = this.deps.sets.save(plan);
    const started = performance.now();
    const { prepared } = await this.deps.provisioner.ensureRuntime('script', signal, set.id);
    this.deps.logger.info({ librarySetId: set.id, libraries: set.requested, prepared, durationMs: Math.round(performance.now() - started) }, 'libraries installed');
    return set;
  }

  /** Every library in the included environment, read once from the committed lock. */
  private included(): readonly LockedPackage[] {
    return this.includedLibraries ??= readLock(readFileSync(INCLUDED_LOCK, 'utf8'));
  }

  private async firstRelease(name: string, signal: AbortSignal): Promise<{ readonly at: string | null }> {
    const at = await this.deps.pypi.firstReleasedAt(name, signal);
    if (at === undefined) throw new LibraryRefusedError('unknown', name);
    return { at };
  }

  /** Let uv choose versions in a folder of its own, without building or installing anything. */
  private async choose(requested: readonly string[], signal: AbortSignal): Promise<{ readonly pyproject: string; readonly lockText: string; readonly added: readonly LockedPackage[] }> {
    const included = this.included();
    const pyproject = renderLibraryProject(requested, included, this.platform, this.deps.arch ?? process.arch);
    mkdirSync(this.deps.envsDir, { recursive: true });
    const dir = mkdtempSync(path.join(this.deps.envsDir, 'check-'));
    try {
      const settings = path.join(dir, 'uv.toml');
      writeFileSync(path.join(dir, 'pyproject.toml'), pyproject);
      writeFileSync(settings, renderLibrarySettings(included, this.now()));
      const result = await this.processes.run({ command: uvCommand(this.platform), args: LIBRARY_COMMANDS.choose(dir, settings), cwd: dir, env: libraryEnvironment(process.env), timeoutMs: CHOOSE_TIMEOUT_MS, signal });
      signal.throwIfAborted();
      if (result.spawnError) throw new PythonRuntimeUnavailableError('uv', uvInstallHint(this.platform));
      if (result.timedOut) throw new LibraryCheckUnavailableError('PyPI');
      if (result.exitCode !== 0) throw explainLockFailure(`${result.stderr}\n${result.stdout}`, requested);
      const lockText = withoutOptions(readFileSync(path.join(dir, 'uv.lock'), 'utf8'));
      return { pyproject, lockText, added: this.addedLibraries(lockText, requested) };
    } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); }
  }

  /**
   * The libraries a lock adds. uv already applied every rule; this looks at the
   * result as well, because a setting uv ignores would otherwise go unnoticed.
   */
  private addedLibraries(lockText: string, requested: readonly string[]): readonly LockedPackage[] {
    const versions = new Map(this.included().map(({ name, version }) => [name, version]));
    const locked = readLock(lockText);
    const newest = this.now().getTime() - LIBRARY_MIN_AGE_DAYS * 86_400_000;
    for (const { name, version, fromPypi, wheels } of locked) {
      const known = versions.get(name);
      if (known !== undefined && known !== version) throw new LibraryRefusedError('conflict', requested[0]!);
      if (known !== undefined) continue;
      if (!fromPypi || wheels.length === 0) throw new LibraryRefusedError('not_ready_built', name);
      if (wheels.every(({ uploadedAt }) => uploadedAt !== null && Date.parse(uploadedAt) > newest)) throw new LibraryRefusedError('too_new', name);
    }
    const missing = requested.find((name) => !locked.some((library) => library.name === name));
    if (missing) throw new LibraryRefusedError('conflict', missing);
    return locked.filter(({ name }) => !versions.has(name));
  }

  /** Look up known problems for all of them, and the origin of the requested ones. */
  private async inspect(added: readonly LockedPackage[], firstReleases: ReadonlyMap<string, { readonly at: string | null }>, signal: AbortSignal): Promise<LibraryRecord[]> {
    const [problems, origins] = await Promise.all([
      this.deps.osv.problems(added, signal),
      Promise.all(added.map(({ name, version, wheels }) => firstReleases.has(name) ? this.deps.pypi.builtFrom(name, version, wheels[0]!.filename, signal) : null)),
    ]);
    const records = added.map(({ name, version, wheels }, index): LibraryRecord => ({ name, version, requested: firstReleases.has(name), releasedAt: wheels.map(({ uploadedAt }) => uploadedAt).filter((at) => at !== null).sort()[0] ?? null, origin: origins[index]!, firstReleasedAt: firstReleases.get(name)?.at ?? null, problems: problems.get(name) ?? [] }));
    const reported = findMalicious(records);
    if (reported) throw new LibraryRefusedError('malicious', reported);
    return records;
  }

  private now(): Date { return this.deps.now?.() ?? new Date(); }
}

/** @throws LibraryRefusedError when the text cannot be a library name. */
function requireName(name: string): string {
  const normalized = normalizeLibraryName(name);
  if (!normalized) throw new LibraryRefusedError('bad_name', '');
  return normalized;
}
