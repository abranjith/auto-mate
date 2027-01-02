// ---------------------------------------------------------------------------
// Starting saved code that was already approved (FEAT-123).
//
// No checks, no test data, and no second question: the person approved this
// exact code, and **Start** is their go-ahead for this file. The gate in front
// of the script stays as it is: `openGated` compares the code and a fresh
// probe of the runtime with the approval recorded here, and starts nothing
// when either differs.
// ---------------------------------------------------------------------------

import { canonicalStringify, sha256Hex, type ExecutionStatus, type UnnumberedConversationEvent } from '@automate/core';
import type { Logger } from 'pino';
import type { ApprovalRepository } from '../db/repositories/approval-repository';
import type { CodeVersionRepository } from '../db/repositories/code-version-repository';
import type { ExecutionRepository } from '../db/repositories/execution-repository';
import type { ExecutionReuseRepository } from '../db/repositories/execution-reuse-repository';
import type { TemplateApprovalRow } from '../db/repositories/template-approval-repository';
import type { ScriptRunService } from '../execution/script-run-service';
import type { RuntimeProbe } from '../verification/runtime-probe';
import type { SavedApprovals } from './saved-approvals';

export interface ApprovedStartDependencies {
  readonly executions: Pick<ExecutionRepository, 'getById'>;
  readonly reuse: Pick<ExecutionReuseRepository, 'getByExecution'>;
  readonly versions: Pick<CodeVersionRepository, 'findFinal'>;
  readonly approvals: Pick<ApprovalRepository, 'startSaved'>;
  readonly saved: Pick<SavedApprovals, 'covering'>;
  readonly probe: RuntimeProbe;
  readonly scriptRuns: Pick<ScriptRunService, 'runToEnd'>;
  readonly publish: (executionId: number, event: UnnumberedConversationEvent) => void;
  readonly logger: Pick<Logger, 'info' | 'warn'>;
}

/** Runs approved saved code without checking it again. */
export class ApprovedStart {
  constructor(private readonly deps: ApprovedStartDependencies) {}

  /**
   * Run a pending saved-code execution when an approval covers its code on this runtime.
   * @returns Whether it ran. `false` leaves the execution untouched for the full path.
   */
  async run(executionId: number, signal: AbortSignal): Promise<boolean> {
    const version = this.deps.versions.findFinal(executionId);
    const revisionId = this.deps.reuse.getByExecution(executionId)?.templateRevisionId ?? null;
    if (!version?.contentDigest || revisionId === null) return false;
    const fingerprint = await this.runtime(executionId, version.librarySetId, signal);
    signal.throwIfAborted();
    const approval = fingerprint === null ? undefined : this.deps.saved.covering(revisionId, version.contentDigest, fingerprint);
    if (!approval) return false;
    this.record(executionId, version.id, approval);
    await this.deps.scriptRuns.runToEnd(executionId, signal);
    return true;
  }

  /** The runtime the code would run on, or null when it cannot be read: the full path then explains why. */
  private async runtime(executionId: number, librarySetId: number | null, signal: AbortSignal): Promise<string | null> {
    try { return (await this.deps.probe.probe(signal, { codeOnly: true, librarySetId })).fingerprint; }
    catch (cause) { this.deps.logger.warn({ executionId, aborted: signal.aborted, reason: cause instanceof Error ? cause.name : 'unknown' }, 'runtime probe failed before an approved start'); return null; }
  }

  /** Record this run's go-ahead, which names no checks because none ran, and move it to `executing`. */
  private record(executionId: number, codeVersionId: number, approval: TemplateApprovalRow): void {
    const { contentDigest, runtimeFingerprint, rulesVersion, revisionId } = approval;
    const settings = this.deps.executions.getById(executionId)!.settingValues;
    const intentDigest = sha256Hex(canonicalStringify({ revisionId, contentDigest, runtimeFingerprint, rulesVersion, settings }));
    const row = this.deps.approvals.startSaved({ executionId, codeVersionId, contentDigest, runtimeFingerprint, intentDigest });
    const at = new Date().toISOString();
    this.deps.publish(executionId, { type: 'approval_decided', approvalId: row.id, decision: 'approved', acknowledgedWarnings: false, approvedEarlierAt: approval.approvedAt.toISOString(), at });
    this.deps.publish(executionId, { type: 'state_changed', from: 'pending' satisfies ExecutionStatus, to: 'executing', at });
    this.deps.logger.info({ executionId }, 'approved saved code started without checks');
  }
}
