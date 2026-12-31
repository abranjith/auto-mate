// ---------------------------------------------------------------------------
// What a person is told when the AI service cannot be used (FEAT-116).
//
// One table decides the wording for the connection check, Settings, setup, and
// a failed run. It is never built from a provider's own message: that text is
// shown only behind "Show technical details".
// ---------------------------------------------------------------------------

import type { ConnectionStatus } from '../contracts/credential-api';
import { ERROR_CODES } from '../errors/error-codes';

/** A problem with the AI service, in the application's words. */
export interface ProviderProblem {
  readonly status: Exclude<ConnectionStatus, 'works'>;
  readonly code: string;
  readonly headline: string;
  readonly message: string;
  /** False only when waiting is the fix, so changing the connection would not help. */
  readonly canReconnect: boolean;
}

const PROBLEMS: Readonly<Record<ProviderProblem['status'], ProviderProblem>> = {
  no_credential: { status: 'no_credential', code: ERROR_CODES.AGENT_AUTH_UNAVAILABLE, headline: 'No AI service is connected.', message: 'Auto-Mate needs an AI service to write a script for you. Connect one, then try again.', canReconnect: true },
  not_renewed: { status: 'not_renewed', code: ERROR_CODES.AGENT_SIGN_IN_EXPIRED, headline: 'Auto-Mate could not renew your sign-in.', message: 'Try again. If that does not help, sign in to the AI service again.', canReconnect: true },
  model_unknown: { status: 'model_unknown', code: ERROR_CODES.AGENT_MODEL_NOT_FOUND, headline: 'The chosen AI model is not available.', message: 'Choose another model.', canReconnect: true },
  temporary: { status: 'temporary', code: ERROR_CODES.AGENT_PROVIDER_UNAVAILABLE, headline: 'The AI service could not be reached, or it is busy.', message: 'Check your internet connection and try again in a moment. Your sign-in may be fine.', canReconnect: false },
  refused: { status: 'refused', code: ERROR_CODES.AGENT_REQUEST_REFUSED, headline: 'The AI service did not accept the request.', message: 'The key may be wrong or incomplete, the account may have no credit or have reached a limit, or it may not include this model.', canReconnect: true },
};

/** The sentence shown when a check succeeds. */
export const CONNECTION_WORKS_MESSAGE = 'The connection works.';

/** Every stored code that means the AI service could not be used. */
export const PROVIDER_PROBLEM_CODES: ReadonlySet<string> = new Set(Object.values(PROBLEMS).map(({ code }) => code));

/**
 * Explain one connection status.
 *
 * @param status Any status except `works`.
 * @returns The code and the application's own wording.
 * @example describeProviderProblem('refused').headline // 'The AI service did not accept the request.'
 */
export function describeProviderProblem(status: ProviderProblem['status']): ProviderProblem {
  return PROBLEMS[status];
}

/**
 * Find the problem a stored error code stands for.
 *
 * @param code A code from a run or a response.
 * @returns The problem, or undefined when the code is about something else.
 * @example providerProblemForCode('AGENT_REQUEST_REFUSED')?.status // 'refused'
 */
export function providerProblemForCode(code: string | null): ProviderProblem | undefined {
  return Object.values(PROBLEMS).find((problem) => problem.code === code);
}
