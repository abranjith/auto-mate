/**
 * Reading how a provider request ended, without reading any provider's own
 * error text (FEAT-116 TASK-002). Pi's rules decide what is temporary.
 */

import { ModelsError, isRetryableAssistantError, type AssistantMessage } from '@earendil-works/pi-ai';
import { readStoredCredential, type ModelRuntime } from '@earendil-works/pi-coding-agent';
import { describeProviderProblem, type AgentError, type ProviderProblem } from '@automate/core';

/** A shorter header value is a setting such as `true`; scrubbing it would damage ordinary text. */
const MIN_HEADER_SECRET_CHARS = 8;

/** The message of a thrown value. */
const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

/**
 * Decide whether a failed request is worth repeating, by the rule Pi's own retries use.
 *
 * @param message Pi's message for the failure.
 * @returns `temporary` or `refused`.
 * @example statusOfMessage(reply.errorMessage)
 */
export function statusOfMessage(message: string | undefined): 'temporary' | 'refused' {
  const failed = { role: 'assistant', stopReason: 'error', errorMessage: message } as AssistantMessage;
  return isRetryableAssistantError(failed) ? 'temporary' : 'refused';
}

/**
 * Decide what a thrown Pi error means.
 *
 * @param cause The thrown value.
 * @returns `not_renewed` for an account sign-in Pi could not renew, otherwise temporary or refused.
 * @example statusOfCause(cause)
 */
export function statusOfCause(cause: unknown): 'not_renewed' | 'temporary' | 'refused' {
  if (cause instanceof ModelsError && cause.code === 'oauth') return 'not_renewed';
  return statusOfMessage(messageOf(cause));
}

/**
 * Build the error a run reports: the application's own words, with Pi's message kept apart.
 *
 * @param status What went wrong.
 * @param detail Pi's message, already sanitized.
 * @returns The seam error.
 * @example providerError('refused', ctx.sanitizeText(message))
 */
export function providerError(status: ProviderProblem['status'], detail: string | undefined): AgentError {
  const problem = describeProviderProblem(status);
  return { code: problem.code, message: `${problem.headline} ${problem.message}`, ...(detail ? { detail } : {}) };
}

/**
 * The tokens of a stored account sign-in. Read before Pi is asked to renew it,
 * because the message of a failed renewal can repeat one of them.
 *
 * @param provider Provider key.
 * @param authPath The credential file.
 * @returns The tokens; empty for a key, or when nothing is stored.
 * @example secrets.push(...storedTokens(provider, authPath));
 */
export function storedTokens(provider: string, authPath: string): readonly string[] {
  const stored = readStoredCredential(provider, authPath);
  return stored?.type === 'oauth' ? [stored.access, stored.refresh].filter((token) => typeof token === 'string' && token.length > 0) : [];
}

/**
 * Collect the secrets a request will use, so they can be scrubbed by exact match.
 * Asking Pi for them also renews an account sign-in that is about to run out.
 *
 * @param runtime The runtime that will send the request.
 * @param provider Provider key.
 * @param authPath The credential file, for the tokens of an account sign-in.
 * @param signal The caller's cancellation.
 * @returns The secrets and whether Pi resolved a credential at all.
 * @throws ModelsError with code `oauth` when a sign-in could not be renewed.
 * @example const { secrets } = await resolveSecrets(runtime, provider, authPath);
 */
export async function resolveSecrets(runtime: Pick<ModelRuntime, 'getAuth'>, provider: string, authPath: string, signal?: AbortSignal): Promise<{ readonly resolved: boolean; readonly secrets: readonly string[] }> {
  const result = await runtime.getAuth(provider, signal ? { signal } : undefined);
  const headers = Object.entries(result?.auth.headers ?? {})
    .flatMap(([name, value]) => (typeof value === 'string' && value.length >= MIN_HEADER_SECRET_CHARS && /auth|key|token/i.test(name) ? [value, value.replace(/^\S+\s+/, '')] : []));
  const secrets = [result?.auth.apiKey, ...headers, ...storedTokens(provider, authPath)].filter((secret): secret is string => typeof secret === 'string' && secret.length > 0);
  return { resolved: result !== undefined, secrets: [...new Set(secrets)] };
}
