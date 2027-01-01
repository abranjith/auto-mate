// ---------------------------------------------------------------------------
// One reading per version of the code (FEAT-123).
//
// What the rules say about a set of files depends only on the files and the
// rules, so an answer is kept under the files' own digest and the rules'
// version. The test run, the recorded check, and the approved run then share
// one reading. A changed byte, an extra Python file, or new rules give another
// key, so the code is read again.
//
// Only code with nothing to rewrite is remembered: a finding is always read
// again, so a mistake here can never let refused code through.
// ---------------------------------------------------------------------------

import { createHash } from 'node:crypto';
import { ACCESS_RULES_VERSION, computeVersionDigest, type AccessEntry } from '@automate/core';
import type { SafeguardCheck, SafeguardFile, SafeguardResult } from './safeguard-checker';

/** Where answers are kept between runs of the application: the code versions themselves. */
export interface AccessStore {
  /** What the code with this digest uses, when these rules already passed it. */
  findAccess(contentDigest: string, rulesVersion: number): readonly AccessEntry[] | null;
  /** Keep an answer on every stored version with this digest. */
  recordAccess(contentDigest: string, rulesVersion: number, access: readonly AccessEntry[]): void;
}

/** Drafts have no stored version yet, so the latest answers are also kept in memory. */
const MAX_RECENT = 50;

/** The digest a stored version of these files has. */
export function digestOf(files: readonly SafeguardFile[]): string {
  return computeVersionDigest(files.map(({ path, content }) => ({ path, sha256: createHash('sha256').update(content, 'utf8').digest('hex') })));
}

/** Reads code once, and answers from what it kept after that. */
export class RememberingSafeguard implements SafeguardCheck {
  private readonly recent = new Map<string, readonly AccessEntry[]>();
  constructor(private readonly inner: SafeguardCheck, private readonly store: AccessStore, private readonly rulesVersion = ACCESS_RULES_VERSION) {}

  /**
   * Answer from an earlier reading of exactly these files, or read them now.
   * @throws CheckerUnavailableError when they had to be read and the check did not finish.
   */
  async check(files: readonly SafeguardFile[], signal: AbortSignal): Promise<SafeguardResult> {
    if (signal.aborted) return { status: 'aborted' };
    const digest = digestOf(files);
    const known = this.recent.get(digest) ?? this.store.findAccess(digest, this.rulesVersion);
    if (known) {
      this.keep(digest, known);
      return { status: 'checked', findings: [], overflow: 0, access: known };
    }
    const result = await this.inner.check(files, signal);
    if (result.status === 'checked' && result.findings.length === 0 && result.overflow === 0) this.keep(digest, result.access);
    return result;
  }

  private keep(digest: string, access: readonly AccessEntry[]): void {
    this.recent.delete(digest);
    this.recent.set(digest, access);
    if (this.recent.size > MAX_RECENT) this.recent.delete(this.recent.keys().next().value!);
    this.store.recordAccess(digest, this.rulesVersion, access);
  }
}
