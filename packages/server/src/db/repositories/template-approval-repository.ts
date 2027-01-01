import { and, desc, eq } from 'drizzle-orm';
import { RepositoryError } from '@automate/core';
import type { DatabaseConnection } from '../client';
import { templateApproval } from '../schema';

type Tx = Parameters<Parameters<DatabaseConnection['db']['transaction']>[0]>[0];
export type TemplateApprovalRow = typeof templateApproval.$inferSelect;
/** What one approval of saved code covers. `access` is the stored list and may name a person's folders. */
export type NewTemplateApproval = Pick<TemplateApprovalRow, 'revisionId' | 'contentDigest' | 'runtimeFingerprint' | 'rulesVersion' | 'access'>;

/** Exclusive persistence boundary for `template_approval`: which saved code a person approved, on which runtime and rules (FEAT-123). */
export class TemplateApprovalRepository {
  constructor(private readonly connection: DatabaseConnection, private readonly now: () => Date = () => new Date()) {}

  /** Record an approval inside the caller's transaction. Approving the same thing again renews its date. */
  record(tx: Tx, input: NewTemplateApproval): void {
    const approvedAt = this.now();
    tx.insert(templateApproval).values({ ...input, approvedAt })
      .onConflictDoUpdate({ target: [templateApproval.revisionId, templateApproval.runtimeFingerprint, templateApproval.rulesVersion], set: { contentDigest: input.contentDigest, access: input.access, approvedAt } }).run();
  }

  /** Give a restored revision the approvals of the one it copies. The code is the same, so the dates stay. */
  copy(tx: Tx, fromRevisionId: number, toRevisionId: number): void {
    for (const { contentDigest, runtimeFingerprint, rulesVersion, access, approvedAt } of tx.select().from(templateApproval).where(eq(templateApproval.revisionId, fromRevisionId)).all())
      tx.insert(templateApproval).values({ revisionId: toRevisionId, contentDigest, runtimeFingerprint, rulesVersion, access, approvedAt }).run();
  }

  find(revisionId: number, runtimeFingerprint: string, rulesVersion: number): TemplateApprovalRow | undefined {
    return this.read(() => this.connection.db.select().from(templateApproval).where(and(eq(templateApproval.revisionId, revisionId), eq(templateApproval.runtimeFingerprint, runtimeFingerprint), eq(templateApproval.rulesVersion, rulesVersion))).get());
  }

  /** The newest approval of a revision on any runtime and rules. */
  latest(revisionId: number): TemplateApprovalRow | undefined {
    return this.read(() => this.connection.db.select().from(templateApproval).where(eq(templateApproval.revisionId, revisionId)).orderBy(desc(templateApproval.approvedAt), desc(templateApproval.id)).limit(1).get());
  }

  private read<T>(action: () => T): T {
    try { return action(); } catch (cause) { throw new RepositoryError('Saved approvals could not be read.', cause); }
  }
}
