// ---------------------------------------------------------------------------
// Post-run review (FEAT-107 TASK-012): running and succeeding are different
// questions. A run that exited 0 waits in `awaiting_review` until a person
// says whether it did what they wanted.
//
//   accepted → `completed` (now meaning a person said so)
//   rejected → `rejected`, the feedback stored, and a NEW execution seeded
//              through FEAT-106's retry path with `trigger = 'feedback'`
//
// The rejected run is never mutated beyond its verdict: its verification,
// approval, run, and transcript stay readable, and history keeps both. The
// person's verdict is recorded BEFORE the retry is attempted, so a retry
// refused at the concurrency cap never rolls the verdict back.
//
// Feedback is user input. It reaches the provider only as the retry's
// `user_prompt` source (the guidance), and it is never logged.
// ---------------------------------------------------------------------------

import { AutoMateError, ExecutionNotFoundError, MAX_REVIEW_FEEDBACK_CHARS, ReviewNotPendingError, ValidationError, feedbackProblem, isSavedCodeRun, type ReviewRequest, type ReviewResponse } from '@automate/core';
import type { Logger } from 'pino';
import type { ExecutionRepository, ExecutionRow } from '../db/repositories/execution-repository';
import type { ExecutionReuseRepository } from '../db/repositories/execution-reuse-repository';
import type { ExecutionStateWriter, Publish } from './execution-state-writer';

export interface ReviewServiceDependencies {
  readonly executions: ExecutionRepository;
  /** FEAT-111: rejecting a saved-code run creates no retry. */
  readonly reuse: Pick<ExecutionReuseRepository, 'getByExecution'>;
  readonly state: ExecutionStateWriter;
  readonly publish: Publish;
  /** FEAT-106's retry, with the feedback as guidance and `trigger = 'feedback'`. */
  readonly retry: (executionId: number, feedback: string) => { readonly execution: ExecutionRow };
  readonly logger: Pick<Logger, 'info' | 'warn'>;
  readonly maxFeedbackChars?: number;
  /** Told about every accepted result (FEAT-116). Its failure never affects the review. */
  readonly onAccepted?: (executionId: number) => void;
  /** FEAT-125: keeps the app this run made and marks the run accepted. Null when the run made no app. */
  readonly acceptApp?: (executionId: number, name?: string) => { readonly appId: number; readonly versionNumber: number } | null;
}

/** What the caller knows about the outside when a verdict arrives. */
export interface ReviewContext {
  /** False when no AI service is connected, so a retry could not start. */
  readonly connected: boolean;
}

/** Records a person's verdict on a result. */
export class ReviewService {
  constructor(private readonly deps: ReviewServiceDependencies) {}

  /**
   * Accept or reject a result. The verdict is recorded even when no AI service is connected.
   * @returns The execution's new status and, for a rejection, the retry it seeded.
   * @throws ReviewNotPendingError outside `awaiting_review`; ValidationError for blank or over-long feedback; the retry's own error (for example EXECUTION_LIMIT_REACHED) after the verdict is recorded.
   */
  review(executionId: number, request: ReviewRequest, context: ReviewContext = { connected: true }): ReviewResponse {
    const execution = this.deps.executions.getById(executionId);
    if (!execution) throw new ExecutionNotFoundError(executionId);
    if (execution.status !== 'awaiting_review') throw new ReviewNotPendingError(executionId, execution.status);
    if (request.verdict === 'accepted') return this.accept(executionId, request.appName);
    const problem = feedbackProblem(request.feedback, this.deps.maxFeedbackChars ?? MAX_REVIEW_FEEDBACK_CHARS);
    if (problem) throw new ValidationError(problem);
    return this.reject(executionId, request.feedback!, context);
  }

  private accept(executionId: number, appName?: string): ReviewResponse {
    const savedApp = this.deps.acceptApp?.(executionId, appName) ?? null;
    if (!savedApp) this.deps.executions.markReviewed(executionId, 'accepted', null);
    this.deps.publish(executionId, { type: 'review_decided', verdict: 'accepted', retryExecutionId: null, at: new Date().toISOString() });
    if (savedApp) this.deps.publish(executionId, { type: 'app_saved', ...savedApp, at: new Date().toISOString() });
    this.deps.state.announce(executionId, 'awaiting_review', 'completed');
    this.deps.logger.info({ executionId, verdict: 'accepted' }, 'review decided');
    try { this.deps.onAccepted?.(executionId); }
    catch { this.deps.logger.warn({ executionId }, 'the accepted result could not be recorded for setup'); }
    return { status: 'completed', retryExecutionId: null, ...(savedApp ? { savedApp } : {}) };
  }

  /** Record a rejection that starts no new attempt, and name what the person can do instead. */
  private rejectWithoutRetry(executionId: number, nextSteps: NonNullable<ReviewResponse['nextSteps']>, reason: string): ReviewResponse {
    this.deps.publish(executionId, { type: 'review_decided', verdict: 'rejected', retryExecutionId: null, at: new Date().toISOString() });
    this.deps.state.announce(executionId, 'awaiting_review', 'rejected');
    this.deps.logger.info({ executionId, verdict: 'rejected', retryExecutionId: null, reason }, 'review decided without a retry');
    return { status: 'rejected', retryExecutionId: null, nextSteps };
  }

  private reject(executionId: number, feedback: string, context: ReviewContext): ReviewResponse {
    this.deps.executions.markReviewed(executionId, 'rejected', feedback);
    if (isSavedCodeRun(this.deps.reuse.getByExecution(executionId)?.kind as 'run' | 'replay' | 'repair' | null)) return this.rejectWithoutRetry(executionId, ['repair', 'replay'], 'saved code');
    if (!context.connected) return this.rejectWithoutRetry(executionId, ['connect_provider'], 'no AI service');
    let retry: ExecutionRow | null = null;
    let failure: unknown = null;
    try { retry = this.deps.retry(executionId, feedback).execution; }
    catch (cause) { failure = cause; }
    this.deps.publish(executionId, { type: 'review_decided', verdict: 'rejected', retryExecutionId: retry?.id ?? null, at: new Date().toISOString() });
    this.deps.state.announce(executionId, 'awaiting_review', 'rejected');
    this.deps.logger.info({ executionId, verdict: 'rejected', retryExecutionId: retry?.id ?? null }, 'review decided');
    if (failure) {
      this.deps.logger.warn({ executionId, code: failure instanceof AutoMateError ? failure.code : 'UNKNOWN' }, 'feedback retry could not start; the rejection stands');
      throw failure;
    }
    return { status: 'rejected', retryExecutionId: retry!.id };
  }
}
