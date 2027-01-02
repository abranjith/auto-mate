// ---------------------------------------------------------------------------
// The one gate in front of generated Python (FEAT-118).
//
// It implements the unchanged `PythonRunner` seam and wraps the real runner,
// so the generation and verification stacks cannot reach Python without it:
// a path that forgets to call a check cannot skip it. FEAT-123 can replace
// the inner runner without touching this file.
//
// What it lets through still runs with this application's full access. The
// check lowers the chance of an accident; it is NOT a boundary.
// ---------------------------------------------------------------------------

import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { SafeguardBlockedError, type PythonRunRequest, type PythonRunResult, type PythonRunner, type PythonRuntimeInfo } from '@automate/core';
import { PROBE_SCRIPT } from '../verification/runtime-probe';
import { checkWithLog, safeguardUnavailable, type SafeguardCheck, type SafeguardFile, type SafeguardLogger } from './safeguard-checker';

/** Reads every Python file a run could load, and starts the run only when none breaks a rule. */
export class SafeguardedPythonRunner implements PythonRunner {
  constructor(private readonly inner: PythonRunner, private readonly safeguard: SafeguardCheck, private readonly logger: SafeguardLogger) {}

  /** Passes through: no generated code is involved. */
  probe(): Promise<PythonRuntimeInfo> { return this.inner.probe(); }

  /** Passes through: no generated code is involved. */
  ensureEnvironment(signal: AbortSignal, librarySetId: number | null = null): Promise<void> { return this.inner.ensureEnvironment(signal, librarySetId); }

  /**
   * Check, then run. The application's own runtime probe is the only code let through unread.
   * @returns The inner runner's result, or `aborted` when the check was stopped.
   * @throws SafeguardBlockedError when the code breaks a rule; CheckerUnavailableError when it could not be checked. Neither starts anything.
   */
  async run(request: PythonRunRequest): Promise<PythonRunResult> {
    const [first, second] = request.args;
    if (first === '-c' && second === PROBE_SCRIPT && request.args.length === 2) return this.inner.run(request);
    // Code given on the command line is in no file, so there is nothing to read.
    if (first === undefined || first === '-c') throw safeguardUnavailable();
    const files = readPythonFiles(request.workingDir);
    const isScript = first !== '-m';
    if (files.length === 0 || (isScript && !files.some((file) => file.path === path.posix.normalize(first.replace(/\\/g, '/'))))) throw safeguardUnavailable();
    const result = await checkWithLog(this.safeguard, files, { executionId: request.executionId, stage: isScript ? 'script' : 'tests' }, this.logger, request.signal);
    if (result.status === 'aborted') return { outcome: 'aborted', exitCode: null, stdout: '', stderr: '', droppedBytes: 0, durationMs: 0 };
    if (result.findings.length > 0) throw new SafeguardBlockedError(result.findings, result.overflow);
    return this.inner.run(request);
  }
}

/**
 * Read every `.py` file under a directory, with forward-slash relative paths in a stable order.
 * @throws CheckerUnavailableError for anything that cannot be read as it will run: a link, unreadable bytes, or text that is not UTF-8.
 */
export function readPythonFiles(root: string): SafeguardFile[] {
  const files: SafeguardFile[] = [];
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const visit = (directory: string, prefix: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) throw safeguardUnavailable();
      if (entry.isDirectory()) visit(target, `${prefix}${entry.name}/`);
      else if (/\.pyw?$/i.test(entry.name)) files.push({ path: `${prefix}${entry.name}`, content: decoder.decode(readFileSync(target)) });
    }
  };
  try { visit(root, ''); }
  catch { throw safeguardUnavailable(); }
  return files.sort((left, right) => (left.path < right.path ? -1 : 1));
}
