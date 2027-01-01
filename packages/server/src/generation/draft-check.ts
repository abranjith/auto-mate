// ---------------------------------------------------------------------------
// The rules, applied while the AI is still writing (FEAT-123).
//
// Every write is read together with the rest of the draft, so the AI hears
// about a problem at once, before it spends a test run on it. This is help,
// not the gate: `SafeguardedPythonRunner` still reads everything before any of
// it starts, so a check that cannot finish here only leaves the help out.
//
// Everything returned is the application's own words, plus the AI's own file
// names, so nothing here needs the diagnostic filter.
// ---------------------------------------------------------------------------

import { AutoMateError, safeguardInstruction, type AccessEntry, type PythonRunner, type SafeguardFinding, type SafeguardRule } from '@automate/core';
import type { Logger } from 'pino';
import type { CodeVersionRepository } from '../db/repositories/code-version-repository';
import type { SafeguardCheck } from '../safeguard/index';
import type { GenerationRuns } from './generation-run';

/** Problems listed to the AI at once; the rest are counted. */
export const MAX_LISTED_PROBLEMS = 20;
/** One place that broke a rule, and what to do instead. */
export interface CodeProblem { readonly file: string; readonly line: number | null; readonly rule: SafeguardRule; readonly instruction: string }

/** Turn findings into instructions, in the application's own words. */
export function listProblems(findings: readonly SafeguardFinding[], overflow = 0): { readonly problems: readonly CodeProblem[]; readonly moreProblems: number } {
  const problems = findings.slice(0, MAX_LISTED_PROBLEMS).map(({ path: file, line, rule }) => ({ file, line, rule, instruction: safeguardInstruction(rule) }));
  return { problems, moreProblems: findings.length - problems.length + overflow };
}

/** What a version uses and what must be rewritten. */
export interface DraftAnswer { readonly findings: readonly SafeguardFinding[]; readonly overflow: number; readonly access: readonly AccessEntry[] }

export interface DraftCheckDependencies {
  readonly versions: Pick<CodeVersionRepository, 'listFiles'>;
  readonly safeguard: SafeguardCheck;
  readonly runner: Pick<PythonRunner, 'ensureEnvironment'>;
  readonly runs: Pick<GenerationRuns, 'get'>;
  readonly logger: Pick<Logger, 'info' | 'warn'>;
}

/** Reads a version's stored files against the rules. */
export class DraftCheck {
  constructor(private readonly deps: DraftCheckDependencies) {}

  /**
   * Read a version's files.
   * @returns What was found, or null when the check could not finish or the run was stopped. Null never means "nothing found".
   */
  async read(executionId: number, versionId: number): Promise<DraftAnswer | null> {
    const signal = this.deps.runs.get(executionId)?.signal ?? new AbortController().signal;
    const files = this.deps.versions.listFiles([versionId]).map(({ path, content }) => ({ path, content }));
    try {
      await this.deps.runner.ensureEnvironment(signal);
      const result = await this.deps.safeguard.check(files, signal);
      if (result.status === 'aborted') return null;
      this.deps.logger.info({ executionId, fileCount: files.length, problemCount: result.findings.length + result.overflow, accessCount: result.access.length }, 'draft read against the rules');
      return result;
    } catch (cause) {
      this.deps.logger.warn({ executionId, code: cause instanceof AutoMateError ? cause.code : 'INTERNAL_ERROR' }, 'draft could not be read against the rules');
      return null;
    }
  }
}
