// ---------------------------------------------------------------------------
// The safeguard checker (FEAT-118): reads generated Python as text, before
// anything runs it, by handing it to the application's own
// `runtime/launcher/automate_safeguard.py` on standard input.
//
// It fails closed. A check that did not finish — no uv, a timeout, cut-off or
// malformed output — throws; it is never reported as "nothing found".
//
// It answers two questions (FEAT-123): what must be rewritten, and which
// websites, folders, and programs the code uses, so a person can approve them.
//
// This is NOT a boundary: a source check can be got around. Code, file names,
// sites, folders, and programs are never logged; only rule names and counts are.
// ---------------------------------------------------------------------------

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { AccessListSchema, CheckerUnavailableError, SAFEGUARD_RULES, SAFEGUARD_TIMEOUT_MS, type AccessEntry, type SafeguardFinding } from '@automate/core';
import type { Logger } from 'pino';
import { LOCKED_COMMANDS, uvCommand } from '../execution/dependency-policy';
import { ProcessRunner, type ProcessResult } from '../execution/process-runner';
import { WITHHELD_ENV } from '../execution/uv-python-runner';
import { uvInstallHint } from '../preflight/doctor';

/** The checker script, run from the repository and never copied beside generated code. */
export const SAFEGUARD_SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../runtime/launcher/automate_safeguard.py');

/** One Python file to read. `path` is relative to its code version. */
export interface SafeguardFile { readonly path: string; readonly content: string }
export type SafeguardResult =
  | { readonly status: 'checked'; readonly findings: readonly SafeguardFinding[]; readonly overflow: number; /** What the code uses outside its own folders. Complete only when `findings` is empty. */ readonly access: readonly AccessEntry[] }
  | { readonly status: 'aborted' };
/** What the runner wrapper and the verification check need from a checker. */
export interface SafeguardCheck {
  /** @throws CheckerUnavailableError when the check could not finish. */
  check(files: readonly SafeguardFile[], signal: AbortSignal): Promise<SafeguardResult>;
}

const Position = Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]);
const ReportSchema = Type.Object({
  findings: Type.Array(Type.Object({ path: Type.String(), line: Position, column: Position, rule: Type.Union(SAFEGUARD_RULES.map((rule) => Type.Literal(rule))), name: Type.Union([Type.String({ maxLength: 100 }), Type.Null()]) })),
  overflow: Type.Integer({ minimum: 0 }),
  access: AccessListSchema,
});

export interface SafeguardCheckerOptions {
  /** The prepared script environment: the interpreter that would run the code is the one that reads it. */
  readonly envDir: string;
  /** The application's own folder, which generated code may never name. */
  readonly dataFolders?: readonly string[];
  readonly processes?: ProcessRunner;
  readonly platform?: NodeJS.Platform;
  readonly baseEnv?: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
}

/** The error for a check that did not finish. It blocks the run. */
export function safeguardUnavailable(reason = 'Auto-Mate could not finish checking this code, so nothing was started. Try again.', installHint = ''): CheckerUnavailableError {
  return new CheckerUnavailableError('safeguard', installHint, reason);
}

/** Runs the application's checker script over generated Python. */
export class SafeguardChecker implements SafeguardCheck {
  private readonly processes: ProcessRunner;
  constructor(private readonly options: SafeguardCheckerOptions) {
    this.processes = options.processes ?? new ProcessRunner({ platform: options.platform });
  }

  /**
   * Read every file and list what breaks a rule and what the code uses. Nothing in the files is run.
   * @returns The findings and the access, or `aborted` when the person stopped it.
   * @throws CheckerUnavailableError when the check did not finish or its answer could not be read.
   */
  async check(files: readonly SafeguardFile[], signal: AbortSignal): Promise<SafeguardResult> {
    const platform = this.options.platform ?? process.platform;
    const env = Object.fromEntries(Object.entries(this.options.baseEnv ?? process.env).filter(([name]) => !WITHHELD_ENV.test(name)));
    const result = await this.processes.run({ command: uvCommand(platform), args: LOCKED_COMMANDS.runSafeguard(this.options.envDir, SAFEGUARD_SCRIPT), cwd: this.options.envDir, env, timeoutMs: this.options.timeoutMs ?? SAFEGUARD_TIMEOUT_MS, signal, stdin: JSON.stringify({ files, dataFolders: this.options.dataFolders ?? [] }) });
    if (result.aborted) return { status: 'aborted' };
    if (result.spawnError) throw safeguardUnavailable(`Auto-Mate could not check this code because uv could not be started, so nothing was run. Install it with: ${uvInstallHint(platform)}`, uvInstallHint(platform));
    const report = readReport(result, files);
    if (!report) throw safeguardUnavailable();
    return { status: 'checked', findings: report.findings, overflow: report.overflow, access: report.access };
  }
}

/** The checker's answer, or null when it is incomplete, malformed, or about files that were not sent. */
function readReport(result: ProcessResult, files: readonly SafeguardFile[]): Static<typeof ReportSchema> | null {
  if (result.timedOut || result.exitCode !== 0 || result.droppedBytes > 0) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(result.stdout); } catch { return null; }
  if (!Value.Check(ReportSchema, parsed)) return null;
  const sent = new Set(files.map((file) => file.path));
  const paths = [...parsed.findings, ...parsed.access.flatMap((entry) => entry.places)].map((place) => place.path);
  return paths.every((place) => sent.has(place)) ? parsed : null;
}

/** Where a check happened, for its one log line. */
export interface SafeguardContext { readonly executionId: number; readonly stage: 'tests' | 'script' | 'verification' }
export type SafeguardLogger = Pick<Logger, 'info' | 'warn'>;

/**
 * Run a check and record one log line: counts per rule and nothing from the code.
 * @throws CheckerUnavailableError, after logging it, when the check did not finish.
 */
export async function checkWithLog(safeguard: SafeguardCheck, files: readonly SafeguardFile[], context: SafeguardContext, logger: SafeguardLogger, signal: AbortSignal): Promise<SafeguardResult> {
  const started = performance.now();
  const facts = () => ({ ...context, fileCount: files.length, durationMs: Math.round(performance.now() - started) });
  let result: SafeguardResult;
  try { result = await safeguard.check(files, signal); }
  catch (cause) {
    logger.warn({ ...facts(), outcome: 'unavailable' }, 'safeguard check could not finish');
    throw cause;
  }
  if (result.status === 'aborted') { logger.info({ ...facts(), outcome: 'aborted' }, 'safeguard check stopped'); return result; }
  const rules: Partial<Record<SafeguardFinding['rule'], number>> = {};
  for (const { rule } of result.findings) rules[rule] = (rules[rule] ?? 0) + 1;
  if (result.findings.length === 0) logger.info({ ...facts(), outcome: 'clean', accessCount: result.access.length }, 'safeguard check finished');
  else logger.warn({ ...facts(), outcome: 'blocked', rules, overflow: result.overflow }, 'safeguard check blocked the code');
  return result;
}
