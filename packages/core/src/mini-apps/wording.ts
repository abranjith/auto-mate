// What a person reads about an app, in one place (FEAT-125).

import { APP_OPEN_TIMEOUT_MS, MAX_APP_NAME_CHARS } from './limits';
import type { AppProblem } from './app-messages';

/** Above an app that is being tried. */
export const APP_TRIAL_NOTICE = "You're trying it out. Nothing you enter now is kept.";
/** Shown where the browser is not on the tested list. */
export const APP_SAVING_OFF = "This browser can't keep the app's data safely, so nothing you enter is saved. Chrome and Edge can. Don't type private information here.";
/** The same app saved something in another tab. */
export const APP_OPEN_ELSEWHERE = 'This app is open in another tab. Close it there to save here.';
/** The value is over the size limit. */
export const APP_STORAGE_FULL = "There is no room left for this app's data.";
/** What **Ask the AI to fix it** sends as the person's words. */
export const APP_FIX_REQUEST = 'The app did not open properly. Please fix it.';

/**
 * What is sent when the AI changes or fixes an app. Shown before anything is sent.
 * @param provider The AI service's name as the person knows it.
 * @example describeAppSending('Acme')
 */
export function describeAppSending(provider: string): string {
  return `The app's current file and what you write here are sent to ${provider}. What you saved in the app is not sent.`;
}

/**
 * Why an app did not open properly. Used for the person and, in the next attempt, for the AI.
 * @param problem The stored problem, which never holds the error's message.
 * @returns One sentence.
 * @example describeOpenProblem({ kind: 'error', errorName: 'TypeError', line: 12 })
 */
export function describeOpenProblem(problem: AppProblem): string {
  const where = problem.line === undefined ? '' : ` on line ${problem.line}`;
  const name = problem.errorName === undefined ? '' : ` (${problem.errorName})`;
  switch (problem.kind) {
    case 'error': return `The app stopped with an error${name}${where}.`;
    case 'rejection': return `Something in the app failed while it was opening${name}${where}.`;
    case 'blocked': return `The app tried to use something that is not allowed here${problem.directive === undefined ? '' : ` (${problem.directive})`}${where}.`;
    case 'timeout': return `The app did not finish opening within ${APP_OPEN_TIMEOUT_MS / 1000} seconds.`;
    case 'left': return 'The app tried to open another page, so it was closed.';
  }
}

/**
 * Explain what is wrong with an app's name, or return null when it can be used.
 * @param name What the person typed.
 * @example appNameProblem(' ') // 'Give the app a name.'
 */
export function appNameProblem(name: string): string | null {
  if (name.trim() === '') return 'Give the app a name.';
  return name.trim().length > MAX_APP_NAME_CHARS ? `The name can be at most ${MAX_APP_NAME_CHARS} characters.` : null;
}
