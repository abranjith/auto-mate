import { Value } from '@sinclair/typebox/value';
import { classifyFindings, InputContractSchema, LibraryReportedError, RevisionIntegrityError, TemplateNotFoundError, TemplateRevisionNotFoundError, UploadAlreadyAttachedError, UploadNotFoundError, ValidationError, buildTableIndex, rekeyRules, checkCompatibility, compatibilityDigest, libraryNotice, resolveAsOf, type AsOf, type CompatibilityReport, type InputContract, type LibraryNotice, type RuntimeDetail, type SavedStart } from '@automate/core';
import type { Logger } from 'pino';
import type { TemplateRepository, TemplateRevisionRow } from '../db/repositories/template-repository';
import type { ExecutionReuseRepository } from '../db/repositories/execution-reuse-repository';
import type { ExecutionRepository } from '../db/repositories/execution-repository';
import type { UploadRepository } from '../db/repositories/upload-repository';
import type { UploadProfileRepository } from '../db/repositories/upload-profile-repository';
import type { RuntimeEnvironmentRepository } from '../db/repositories/runtime-environment-repository';
import type { SavedApprovals } from './saved-approvals';
import type { LibrarySetRepository } from '../db/repositories/library-set-repository';
import { presentAddedLibraries } from '../libraries/present-library';
import { defaultTimeZone } from '../execution/as-of-storage';

export interface CompatibilityServiceDependencies { readonly librarySets: Pick<LibrarySetRepository, 'getById'>; readonly templates: TemplateRepository; readonly reuse: ExecutionReuseRepository; readonly executions: ExecutionRepository; readonly uploads: UploadRepository; readonly profiles: UploadProfileRepository; readonly runtime: RuntimeEnvironmentRepository; readonly saved: Pick<SavedApprovals, 'covering' | 'startOf'>; readonly logger: Pick<Logger, 'debug'>; readonly now?: () => Date }
export interface CompatibilityRequest { readonly uploadIds: readonly number[]; readonly asOfDate?: string | null; readonly timeZone?: string | null; readonly asOf?: AsOf }
export interface CheckedCompatibility { readonly report: CompatibilityReport; readonly digest: string; readonly asOf: AsOf; readonly revision: TemplateRevisionRow; readonly contract: InputContract }

function contractOf(revision: TemplateRevisionRow): InputContract {
  try {
    const value: unknown = JSON.parse(revision.inputContract);
    if (Value.Check(InputContractSchema, value)) return value;
  } catch { /* Integrity is reported below. */ }
  throw new RevisionIntegrityError();
}

/** Compare stored profiles and runtime metadata; never reads upload bytes or starts a process. */
export class CompatibilityService {
  constructor(private readonly deps: CompatibilityServiceDependencies) {}

  checkStaged(templateId: number, request: CompatibilityRequest): CheckedCompatibility {
    if (!this.deps.templates.getById(templateId)) throw new TemplateNotFoundError(templateId);
    const revision = this.deps.templates.getCurrentRevision(templateId);
    if (!revision) throw new TemplateRevisionNotFoundError(templateId);
    return this.check(revision, request, true);
  }

  /** What **Start** will do for a revision: run it, or check it first. @throws RevisionIntegrityError when a stored file changed. */
  startOf(revision: TemplateRevisionRow): SavedStart {
    const libraries = presentAddedLibraries(this.deps.librarySets, revision.librarySetId);
    return { ...this.deps.saved.startOf(revision, this.deps.runtime.getReady('script', revision.librarySetId)?.fingerprint ?? null), ...(libraries ? { libraries } : {}) };
  }

  /** What was reported about a revision's added libraries since they were added. Reads the last daily lookup; asks nobody. */
  noticeOf(librarySetId: number | null): LibraryNotice | null {
    const set = librarySetId === null ? undefined : this.deps.librarySets.getById(librarySetId);
    return set?.lookup ? libraryNotice(set.records, set.lookup.reports, set.lookup.at.toISOString()) : null;
  }

  /** @throws LibraryReportedError when one of these libraries has been reported as malicious. */
  assertNotReported(librarySetId: number | null): void {
    const reported = this.noticeOf(librarySetId)?.reported;
    if (reported) throw new LibraryReportedError(reported);
  }

  checkExecution(executionId: number): CheckedCompatibility {
    const execution = this.deps.executions.getById(executionId);
    const reuse = this.deps.reuse.getByExecution(executionId);
    if (!execution || !reuse?.templateRevisionId) throw new TemplateRevisionNotFoundError(executionId);
    const revision = this.deps.templates.getRevision(reuse.templateRevisionId);
    if (!revision) throw new TemplateRevisionNotFoundError(reuse.templateRevisionId);
    const bindings = this.deps.reuse.listBindings(executionId);
    const uploads = bindings.length ? bindings.map((binding) => this.deps.uploads.getById(binding.uploadId)).filter((row): row is NonNullable<typeof row> => row !== undefined) : this.deps.uploads.listByTask(execution.taskId);
    const asOf = execution.asOfAt && execution.asOfDate && execution.asOfTimezone && execution.asOfSource ? { at: Math.floor(execution.asOfAt.getTime() / 1000), date: execution.asOfDate, timeZone: execution.asOfTimezone, source: execution.asOfSource as AsOf['source'] } : undefined;
    return this.check(revision, { uploadIds: uploads.map(({ id }) => id), asOf }, false);
  }

  private check(revision: TemplateRevisionRow, request: CompatibilityRequest, staged: boolean): CheckedCompatibility {
    const contract = contractOf(revision);
    const uploads = request.uploadIds.map((id) => {
      const upload = this.deps.uploads.getById(id);
      if (!upload) throw new UploadNotFoundError(id);
      if (staged && upload.taskId !== null) throw new UploadAlreadyAttachedError(id);
      return upload;
    });
    const inputs = uploads.map((upload, position) => ({ position, uploadId: upload.id, inputName: contract.inputs[position]?.inputName ?? upload.storedFilename, label: upload.originalFilename, format: upload.format as 'csv' | 'xlsx', sourceSha256: upload.sha256, tables: this.deps.profiles.listByUpload(upload.id) }));
    const index = buildTableIndex(inputs);
    const { required, demoted } = classifyFindings(index.map(({ table }) => table));
    // A choice the first run made by default is checked when the revision recorded it. One it never recorded is not a reason to stop.
    const recorded = rekeyRules(contract.rules, index);
    const findings = [...required, ...demoted.filter(({ findingKey }) => findingKey in recorded)];
    const current = this.deps.runtime.getReady('script', revision.librarySetId);
    const detail = current?.packageJson ? { pythonVersion: current.pythonVersion, uvVersion: current.uvVersion, platform: current.platform, arch: current.arch, packages: JSON.parse(current.packageJson) as RuntimeDetail['packages'] } : null;
    const nowMs = (this.deps.now?.() ?? new Date()).getTime();
    const asOf = request.asOf ?? resolveAsOf({ nowMs, timeZone: request.timeZone ?? defaultTimeZone(), chosenDate: request.asOfDate });
    if (request.asOf && (request.asOf.timeZone !== (request.timeZone ?? request.asOf.timeZone) || request.asOf.date !== (request.asOfDate ?? request.asOf.date))) throw new ValidationError('The as-of date or time zone changed. Check compatibility again.');
    if (request.asOf) {
      if (asOf.source === 'copied') throw new ValidationError('Choose a date for the new run.');
      const resolved = resolveAsOf({ nowMs: asOf.source === 'now' ? asOf.at * 1000 : nowMs, timeZone: asOf.timeZone, ...(asOf.source === 'chosen' ? { chosenDate: asOf.date } : {}) });
      if (resolved.date !== asOf.date || (asOf.source === 'chosen' && resolved.at !== asOf.at) || (asOf.source === 'now' && asOf.at * 1000 > nowMs)) throw new ValidationError('The as-of date changed. Check compatibility again.');
    }
    const saved = { fingerprint: revision.runtimeFingerprint, detail: JSON.parse(revision.runtimeDetail) as RuntimeDetail };
    const now = current?.fingerprint && detail ? { fingerprint: current.fingerprint, detail } : null;
    // Code approved on today's Python has already been checked there, so the change since it was saved is no news.
    const revisionRuntime = now && this.deps.saved.covering(revision.id, revision.contentDigest, now.fingerprint) ? now : saved;
    const report = checkCompatibility(contract, { inputs: inputs.map((input) => ({ position: input.position, uploadId: input.uploadId, label: input.label, format: input.format, tables: input.tables, profiled: uploads[input.position]?.profileStatus === 'profiled' })), findings, tableIndex: index }, { templateId: revision.templateId, revisionNumber: revision.revisionNumber, revisionRuntime, currentRuntime: now, readsWallClock: revision.readsWallClock, asOf });
    this.deps.logger.debug({ templateId: revision.templateId, status: report.status, blocking: report.findings.filter((item) => item.severity === 'blocking').length, advisory: report.findings.filter((item) => item.severity === 'advisory').length }, 'saved task compatibility checked');
    return { report, digest: compatibilityDigest(report), asOf, revision, contract };
  }
}
