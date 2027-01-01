// ---------------------------------------------------------------------------
// What an earlier attempt did wrong, for the attempt that follows it (FEAT-123).
//
// Only rule names are read, and the sentences for them are written in core, so
// no earlier code, file name, or website is sent to the AI again.
// ---------------------------------------------------------------------------

import { SAFEGUARD_RULES, safeguardRulesOf, type SafeguardRule } from '@automate/core';
import type { ConversationEventRepository } from '../db/repositories/conversation-event-repository';
import type { VerificationRepository } from '../db/repositories/verification-repository';

export interface EarlierRulesDependencies {
  readonly events: Pick<ConversationEventRepository, 'latest'>;
  readonly verifications: Pick<VerificationRepository, 'getLatest' | 'getWithChecks'>;
}

const isRule = (name: string | null): name is SafeguardRule => SAFEGUARD_RULES.some((rule) => rule === name);

/** Reads which rules the last code of a run broke, in its checks or, before those, in its last test run. */
export class EarlierRules {
  constructor(private readonly deps: EarlierRulesDependencies) {}

  /** @returns The broken rules in the order people see them; none when the last code broke none. */
  brokenIn(executionId: number): SafeguardRule[] {
    const checked = this.deps.verifications.getLatest(executionId);
    if (checked) {
      const names = this.deps.verifications.getWithChecks(checked.id)!.findings.filter(({ isBlocking }) => isBlocking).map(({ ruleCode }) => ruleCode);
      return safeguardRulesOf(names.filter(isRule).map((rule) => ({ rule })));
    }
    const tested = this.deps.events.latest(executionId, 'test_run_finished');
    return tested?.type === 'test_run_finished' ? [...tested.safeguardRules ?? []] : [];
  }
}
