// The safeguard check (FEAT-118): the recorded result of reading the stored
// code against the rules in `packages/core/src/verification/safeguard.ts`.
// The same check runs again in front of every start of generated Python
// (`SafeguardedPythonRunner`); this one is what the report shows. It is not a
// boundary and never says so.

import { AutoMateError, describeSafeguardFinding } from '@automate/core';
import type { CodeVersionWithFiles } from '../../db/repositories/code-version-repository';
import { checkWithLog, type SafeguardCheck, type SafeguardLogger } from '../../safeguard/safeguard-checker';
import { capFindings, erroredOutcome, plural, resolveFinding, type CheckOutcome } from './check-result';

export interface SafeguardCheckDependencies { readonly safeguard: SafeguardCheck; readonly logger: SafeguardLogger }

/**
 * Read a version's stored files, which integrity has just matched to their digest.
 * @returns `passed`, `failed` with one blocking finding per place, `errored` when the check could not finish, or null when it was stopped.
 */
export async function runSafeguardCheck(deps: SafeguardCheckDependencies, executionId: number, version: CodeVersionWithFiles, signal: AbortSignal): Promise<CheckOutcome | null> {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  const files = version.files.map(({ path, content }) => ({ path, content }));
  let result;
  try { result = await checkWithLog(deps.safeguard, files, { executionId, stage: 'verification' }, deps.logger, signal); }
  catch (cause) { return erroredOutcome(cause instanceof AutoMateError ? cause.message : 'The code could not be read before running it, so it was not checked.', elapsed()); }
  if (result.status === 'aborted') return null;
  const findings = result.findings.map((finding) => resolveFinding('safeguard', { ruleCode: finding.rule, severity: 'high', confidence: null, filePath: finding.path, line: finding.line, column: finding.column, message: describeSafeguardFinding(finding) }));
  const { kept, overflow } = capFindings(findings);
  const total = findings.length + result.overflow;
  const detail = { fileCount: files.length, total, overflow: overflow + result.overflow };
  if (total === 0) return { status: 'passed', findings: [], summary: `Nothing Auto-Mate blocks was found in ${plural(files.length, 'file')}`, detail, durationMs: elapsed() };
  return { status: 'failed', findings: kept, summary: `${plural(total, 'blocked action')}, so none of this code was run`, detail, durationMs: elapsed() };
}
