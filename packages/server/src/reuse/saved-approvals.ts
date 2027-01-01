// ---------------------------------------------------------------------------
// Which saved code a person has already approved (FEAT-123).
//
// An approval covers exactly one revision's code, one runtime, and one version
// of the rules. When any of them changes, the saved task is checked and shown
// once more, and that approval makes it ready again.
// ---------------------------------------------------------------------------

import { ACCESS_RULES_VERSION, RevisionIntegrityError, computeVersionDigest, parseAccess, parseAccessReasons, sha256Hex, showAccess, type AccessEntry, type SavedStart } from '@automate/core';
import type { CodeVersionRow } from '../db/repositories/code-version-repository';
import type { NewTemplateApproval, TemplateApprovalRepository, TemplateApprovalRow } from '../db/repositories/template-approval-repository';
import type { TemplateRepository, TemplateRevisionRow } from '../db/repositories/template-repository';

type Tx = Parameters<TemplateApprovalRepository['record']>[0];
export interface SavedApprovalsDependencies { readonly approvals: TemplateApprovalRepository; readonly templates: Pick<TemplateRepository, 'listFiles'>; /** The rules in use; a test can raise it. */ readonly rulesVersion?: () => number }

/** Records approvals of saved code, and says whether one covers what would run now. */
export class SavedApprovals {
  constructor(private readonly deps: SavedApprovalsDependencies) {}

  private rules(): number { return this.deps.rulesVersion?.() ?? ACCESS_RULES_VERSION; }

  /**
   * Remember that a person approved this version as a revision's code, inside the caller's transaction.
   * A version whose access these rules did not record is left out, so it is checked and shown next time.
   */
  remember(tx: Tx, revision: Pick<TemplateRevisionRow, 'id' | 'contentDigest'>, version: Pick<CodeVersionRow, 'contentDigest' | 'access' | 'accessRulesVersion'>, runtimeFingerprint: string): void {
    if (version.contentDigest !== revision.contentDigest || version.access === null || version.accessRulesVersion !== this.rules()) return;
    this.deps.approvals.record(tx, { revisionId: revision.id, contentDigest: revision.contentDigest, runtimeFingerprint, rulesVersion: this.rules(), access: version.access } satisfies NewTemplateApproval);
  }

  /** Give a restored revision its source's approvals. */
  copy(tx: Tx, fromRevisionId: number, toRevisionId: number): void { this.deps.approvals.copy(tx, fromRevisionId, toRevisionId); }

  /** The approval that covers this code on this runtime under the rules in use, if there is one. */
  covering(revisionId: number, contentDigest: string, runtimeFingerprint: string): TemplateApprovalRow | undefined {
    const found = this.deps.approvals.find(revisionId, runtimeFingerprint, this.rules());
    return found?.contentDigest === contentDigest ? found : undefined;
  }

  /** What the rules in use read in a revision's code when it was approved, or null when they have not read it. */
  accessOf(revision: Pick<TemplateRevisionRow, 'id' | 'contentDigest'>): readonly AccessEntry[] | null {
    const latest = this.deps.approvals.latest(revision.id);
    return latest?.contentDigest === revision.contentDigest && latest.rulesVersion === this.rules() ? parseAccess(latest.access) : null;
  }

  /**
   * Say what **Start** will do.
   * @param runtimeFingerprint The prepared runtime, or null while Python is not ready.
   * @throws RevisionIntegrityError when a stored file is not the one that was saved.
   */
  startOf(revision: TemplateRevisionRow, runtimeFingerprint: string | null): SavedStart {
    const files = this.deps.templates.listFiles(revision.id);
    if (!files.length || computeVersionDigest(files.map(({ path, content }) => ({ path, sha256: sha256Hex(content) }))) !== revision.contentDigest) throw new RevisionIntegrityError();
    const covering = runtimeFingerprint === null ? undefined : this.covering(revision.id, revision.contentDigest, runtimeFingerprint);
    const shown = covering ?? this.deps.approvals.latest(revision.id);
    const entries = shown ? parseAccess(shown.access) : null;
    const access = entries && showAccess(entries, parseAccessReasons(revision.accessReasons));
    if (covering) return { ready: true, approvedAt: covering.approvedAt.toISOString(), reason: null, access };
    const reason = !shown ? 'not_approved' : runtimeFingerprint === null ? 'runtime_unknown' : shown.rulesVersion !== this.rules() ? 'rules_changed' : 'runtime_changed';
    return { ready: false, approvedAt: null, reason, access };
  }
}
