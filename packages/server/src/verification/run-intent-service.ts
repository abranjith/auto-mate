// ---------------------------------------------------------------------------
// The run intent (FEAT-107 TASK-010): the single assembly point for
// everything the approval gate shows a person, built from STORED ROWS ONLY —
// no probe, no clock, no filesystem — so the same state always yields the
// same object and the same digest. The server rebuilds it when a decision
// arrives and rejects a digest that no longer matches: a person approves what
// they saw, not what the server would run now.
//
// No absolute path appears: inputs are named by the person's original
// filename (a display label), outputs by their declared filename.
// ---------------------------------------------------------------------------

import {
  ExecutionNotFoundError,
  RUN_INTENT_CAVEATS,
  VerificationBlockedError,
  VerificationNotFoundError,
  buildIntentDigest,
  countLines,
  describeRuntime,
  parseAccess,
  parseAccessReasons,
  parseOutputManifest,
  showAccess,
  type ShownAccess,
  shortDigest,
  describeRunSettings,
  effectiveSettings,
  REUSE_INTENT_CAVEAT,
  isSavedCodeRun,
  describeCompatibilityFinding,
  describeRuntimeChange,
  type AsOf,
  type CompatibilityReport,
  type CheckKey,
  type CheckStatus,
  type InputContract,
  type RunIntent,
  type RuntimeDetail,
} from '@automate/core';
import type { CodeVersionRepository, CodeVersionWithFiles } from '../db/repositories/code-version-repository';
import type { ExecutionRepository, ExecutionRow } from '../db/repositories/execution-repository';
import type { UploadProfileRepository } from '../db/repositories/upload-profile-repository';
import type { UploadRepository } from '../db/repositories/upload-repository';
import type { VerificationRepository, VerificationRunWithChecks } from '../db/repositories/verification-repository';
import type { ClarificationRepository } from '../db/repositories/clarification-repository';
import type { TemplateRepository } from '../db/repositories/template-repository';
import { resolveGeneratedInputs, type ExecutionInputs, type ResolvedInput } from '../execution/execution-inputs';
import type { ExecutionReuseRepository, ExecutionReuseRow } from '../db/repositories/execution-reuse-repository';
import type { LibrarySetRepository } from '../db/repositories/library-set-repository';
import { presentAddedLibraries } from '../libraries/present-library';
import { assembleRunAssumptions, type RunAssumptions } from './run-assumptions';

export interface RunIntentServiceDependencies {
  readonly executions: ExecutionRepository;
  readonly versions: CodeVersionRepository;
  readonly verifications: VerificationRepository;
  readonly uploads: UploadRepository;
  readonly inputResolver?: ExecutionInputs;
  readonly reuse?: ExecutionReuseRepository;
  readonly profiles: UploadProfileRepository;
  readonly clarifications: ClarificationRepository;
  readonly templates: TemplateRepository;
  readonly librarySets: Pick<LibrarySetRepository, 'getById'>;
}

/** An intent and the digest an approval must carry. */
export interface BuiltIntent {
  readonly intent: RunIntent;
  readonly intentDigest: string;
  readonly run: VerificationRunWithChecks;
  readonly version: CodeVersionWithFiles;
}

const detailOf = (run: VerificationRunWithChecks, key: CheckKey): Record<string, unknown> => {
  const text = run.checks.find(({ checkKey }) => checkKey === key)?.detail ?? null;
  try { return text ? (JSON.parse(text) as Record<string, unknown>) : {}; } catch { return {}; }
};
/** The stored as-of date, or null for a run made before there was one. */
const asOfOf = ({ asOfAt, asOfDate, asOfTimezone, asOfSource }: ExecutionRow): AsOf | null => (asOfAt && asOfDate && asOfTimezone && asOfSource ? { at: Math.floor(asOfAt.getTime() / 1000), date: asOfDate, timeZone: asOfTimezone, source: asOfSource as AsOf['source'] } : null);
const count = (value: unknown) => (typeof value === 'number' ? value : null);

/** Builds the gate's intent from stored rows. */
export class RunIntentService {
  constructor(private readonly deps: RunIntentServiceDependencies) {}

  /**
   * Assemble the intent for an execution's latest passed verification.
   * @throws ExecutionNotFoundError; VerificationNotFoundError before any pass; VerificationBlockedError when the latest pass does not allow the run.
   */
  buildRunIntent(executionId: number): BuiltIntent {
    const execution = this.deps.executions.getById(executionId);
    if (!execution) throw new ExecutionNotFoundError(executionId);
    const latest = this.deps.verifications.getLatest(executionId);
    if (!latest) throw new VerificationNotFoundError(executionId);
    const run = this.deps.verifications.getWithChecks(latest.id)!;
    if (run.status !== 'passed') throw new VerificationBlockedError(run.summary ?? 'This code has not passed its checks, so it cannot run.');
    const version = this.deps.versions.getByIdWithFiles(run.codeVersionId)!;
    const intent = this.assemble(execution.taskId, executionId, version, run);
    return { intent, intentDigest: buildIntentDigest(intent), run, version };
  }

  private assemble(taskId: number, executionId: number, version: CodeVersionWithFiles, run: VerificationRunWithChecks): RunIntent {
    const tests = detailOf(run, 'tests');
    const runtime = JSON.parse(run.runtimeDetail) as RuntimeDetail;
    const execution = this.deps.executions.getById(executionId)!;
    const reuse = this.deps.reuse?.getByExecution(executionId);
    const resolved = this.deps.inputResolver?.resolve(executionId) ?? resolveGeneratedInputs(this.deps.uploads.listByTask(taskId));
    const asOf = asOfOf(execution);
    const report = reuse?.compatibilityReport ? JSON.parse(reuse.compatibilityReport) as CompatibilityReport : null;
    const libraries = presentAddedLibraries(this.deps.librarySets, version.librarySetId);
    const { declared, values } = effectiveSettings(version.declaredSettings, execution.settingValues);
    return {
      executionId,
      codeVersion: { id: version.id, shortDigest: shortDigest(run.contentDigest), contentDigest: run.contentDigest, fileCount: version.files.length, lineCount: version.files.reduce((sum, { content }) => sum + countLines(content), 0), entrypoint: version.entrypoint },
      verificationRunId: run.id,
      summary: version.summary,
      inputs: this.inputs(resolved),
      outputs: this.outputs(version),
      access: shownAccess(version),
      ...(libraries ? { libraries } : {}),
      checks: run.checks.map(({ checkKey, status, isBlocking, summary }) => ({ checkKey: checkKey as CheckKey, status: status as CheckStatus, isBlocking, summary })),
      verdict: run.summary ?? '',
      blockingCount: run.blockingCount,
      advisoryCount: run.advisoryCount,
      tests: { total: count(tests.total), passed: count(tests.passed), fixtureRowCount: count(tests.fixtureRowCount) },
      runtime: { fingerprint: run.runtimeFingerprint, description: describeRuntime(runtime), packages: runtime.packages.map(({ name, version: packageVersion }) => ({ name, version: packageVersion })) },
      ...this.assumptions(executionId, version, resolved, reuse, asOf),
      ...(declared.length ? { settings: describeRunSettings(declared, values) } : {}),
      asOf,
      reuse: reuse && isSavedCodeRun(reuse.kind as 'run' | 'replay' | 'repair') ? { templateName: reuse.templateName, revisionNumber: reuse.revisionNumber, revisionDigestShort: shortDigest(reuse.revisionDigest), compatibility: { status: report?.status ?? 'compatible', advisories: report?.findings.filter((finding) => finding.severity === 'advisory').map((finding) => describeCompatibilityFinding(finding).headline) ?? [] }, runtimeChanges: this.runtimeChanges(execution, reuse.kind, report, runtime) } : null,
      caveats: reuse && isSavedCodeRun(reuse.kind as 'run' | 'replay' | 'repair') ? [...RUN_INTENT_CAVEATS, REUSE_INTENT_CAVEAT] : [...RUN_INTENT_CAVEATS],
    };
  }

  /** The choices behind the run. Saved code carries the revision's; new code carries what this run asked. */
  private assumptions(executionId: number, version: CodeVersionWithFiles, resolved: readonly ResolvedInput[], reuse: ExecutionReuseRow | undefined, asOf: AsOf | null): RunAssumptions {
    const saved = reuse && isSavedCodeRun(reuse.kind as 'run' | 'replay' | 'repair');
    const revision = saved && reuse.templateRevisionId !== null ? this.deps.templates.getRevision(reuse.templateRevisionId) : undefined;
    return assembleRunAssumptions({
      inputs: resolved.map(({ position, inputName, upload }) => ({ position, inputName, label: upload.originalFilename, format: upload.format as 'csv' | 'xlsx', sourceSha256: upload.sha256, tables: this.deps.profiles.listByUpload(upload.id)})),
      stated: version.assumptions,
      asOf,
      clarifications: saved ? [] : this.deps.clarifications.listByExecution(executionId),
      ...(saved ? { savedContract: revision ? (JSON.parse(revision.inputContract) as InputContract) : null } : {}),
    });
  }

  /**
   * The runtime differences a person approves past. A fresh saved-code run's fit check
   * compared the revision with today's runtime moments ago, so its report is current. A
   * replay copies an older report, so it compares the run it repeats with the runtime this
   * run was just checked on (FEAT-111: "any runtime difference is named in the approval gate").
   */
  private runtimeChanges(execution: ExecutionRow, kind: string, report: CompatibilityReport | null, current: RuntimeDetail): string[] {
    const before = kind === 'replay' && execution.retryOfExecutionId !== null ? this.deps.verifications.getLatest(execution.retryOfExecutionId) : undefined;
    if (!before) return report?.runtime.changes ?? [];
    return describeRuntimeChange(JSON.parse(before.runtimeDetail) as RuntimeDetail, current);
  }

  /** What will be read: the person's own files, by display name, size, and short digest. */
  private inputs(resolved: readonly ResolvedInput[]): RunIntent['inputs'] {
    return resolved.map(({ upload }) => ({
      uploadId: upload.id,
      originalFilename: upload.originalFilename,
      byteSize: upload.byteSize,
      shortSha256: shortDigest(upload.sha256),
      sheets: this.deps.profiles.listByUpload(upload.id).flatMap(({ sheetName }) => (sheetName === null ? [] : [sheetName])),
    }));
  }

  /** What the script says it will write, exactly as declared (validated by the outputs check). */
  private outputs(version: CodeVersionWithFiles): RunIntent['outputs'] {
    const parsed = parseOutputManifest(JSON.stringify({ artifacts: safeArray(version.declaredOutputs) }));
    return (parsed?.artifacts ?? []).map(({ filename, type, title, description }) => ({ filename, type, title, description }));
  }
}

/** What the code uses, with the AI's reasons. Null when no reading was recorded, so it is never shown as none. */
export function shownAccess(version: { readonly access: string | null; readonly accessReasons: string | null }): ShownAccess[] | null {
  const access = parseAccess(version.access);
  return access && showAccess(access, parseAccessReasons(version.accessReasons));
}

function safeArray(text: string | null): unknown[] {
  try { const value: unknown = text ? JSON.parse(text) : []; return Array.isArray(value) ? value : []; } catch { return []; }
}
