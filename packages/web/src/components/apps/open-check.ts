import { APP_OPEN_SETTLE_MS, APP_OPEN_TIMEOUT_MS, type AppProblem } from '@automate/core';

/**
 * Decide whether an app opened without errors: it loaded, and nothing went wrong
 * for a moment after. It answers once; what comes later changes nothing.
 *
 * @example const check = new OpenCheck((problem) => record(problem)); check.loaded();
 */
export class OpenCheck {
  private timer: ReturnType<typeof setTimeout>;
  private done = false;

  /** @param onResult Told null when the app opened, or what went wrong. */
  constructor(private readonly onResult: (problem: AppProblem | null) => void) {
    this.timer = setTimeout(() => this.settle({ kind: 'timeout' }), APP_OPEN_TIMEOUT_MS);
  }

  loaded(): void {
    if (this.done) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.settle(null), APP_OPEN_SETTLE_MS);
  }

  /** @returns True when the problem decided the check, false when the check was over. */
  problem(problem: AppProblem): boolean { return this.settle(problem); }

  /** Give up without an answer. */
  cancel(): void { this.done = true; clearTimeout(this.timer); }

  private settle(problem: AppProblem | null): boolean {
    if (this.done) return false;
    this.cancel();
    this.onResult(problem);
    return true;
  }
}
