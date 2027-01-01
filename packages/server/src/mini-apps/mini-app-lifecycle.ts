// How a run without files ends (FEAT-125). The order matters:
//
//   a limit stopped it              → failed, with that limit's error
//   the person cancelled it         → aborted
//   the AI service failed           → failed, with its error
//   a file passed the check         → awaiting_review: the person tries it
//   files were sent, none passed    → failed, MINI_APP_NOT_READY
//   no file was sent                → completed: it was an answer in words

import { MiniAppNotReadyError, type AgentUsage, type AutoMateError, type ExecutionStatus } from '@automate/core';
import type { RunEnding, RunLifecycle, RunSettlement } from '../conversation/run-strategy';
import type { MiniAppCandidateRepository } from '../db/repositories/mini-app-candidate-repository';
import type { GenerationBudget } from '../generation/generation-budget';

const errorOf = ({ code, message }: { readonly code: string; readonly message: string }) => ({ code, message });

/** The time, spending, and ending rules of a run that can make an app. */
export class MiniAppLifecycle implements RunLifecycle {
  private stopped = false;
  constructor(private readonly deps: { readonly executionId: number; readonly budget: GenerationBudget; readonly candidates: MiniAppCandidateRepository }) {}

  get cancelled(): boolean { return this.stopped; }
  timeRemainingMs(): number { return this.deps.budget.timeRemainingMs(); }
  timeoutError(): AutoMateError { return this.deps.budget.timeoutError(); }

  /** Once a file passed, the work is done and no limit stops the closing sentence. */
  onTurnFinished(usage: AgentUsage): AutoMateError | null {
    this.deps.budget.recordUsage(usage);
    return this.deps.candidates.findPassed(this.deps.executionId) ? null : this.deps.budget.stopReason();
  }

  /** The clock stands still while the person answers a question. */
  onStatusChanged(to: ExecutionStatus): void {
    if (to === 'waiting') this.deps.budget.pause();
    else this.deps.budget.resume();
  }

  cancel(): void { this.stopped = true; }

  settle(ending: RunEnding): RunSettlement {
    if (ending.stopError) return { status: 'failed', error: errorOf(ending.stopError), events: [] };
    if (ending.outcome === 'aborted') return { status: 'aborted', events: [] };
    if (ending.outcome === 'failed') return { status: 'failed', ...(ending.failure ? { error: errorOf(ending.failure) } : {}), events: [] };
    if (this.deps.candidates.findPassed(this.deps.executionId)) return { status: 'awaiting_review', events: [] };
    const used = this.deps.budget.used();
    return used === 0 ? { status: 'completed', events: [] } : { status: 'failed', error: errorOf(new MiniAppNotReadyError(used)), events: [] };
  }
}
