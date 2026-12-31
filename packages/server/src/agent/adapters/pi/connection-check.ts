/**
 * The quick connection check (FEAT-116 TASK-002).
 *
 * It asks Pi for the credential, which also renews an account sign-in, and then
 * sends one very short message. It opens no agent session and writes no log
 * folder. Every way it can end is a result, never an exception, except that the
 * caller's own cancellation is passed on.
 */

import {
  CONNECTION_WORKS_MESSAGE, createSanitizer, describeProviderProblem,
  type AgentAuthSelection, type ConnectionCheckResponse, type ConnectionStatus,
} from '@automate/core';
import type { CredentialStore } from '@earendil-works/pi-ai';
import { disposeRuntime, openPiRuntime, type ModelRuntimeFactory } from './environment';
import { resolveSecrets, statusOfCause, statusOfMessage, storedTokens } from './provider-outcome';

/** How long one check may take. */
export const CONNECTION_CHECK_TIMEOUT_MS = 30_000;
/** Enough of Pi's message to diagnose with, and no more. */
const MAX_TECHNICAL_CHARS = 2_000;

/** Options for {@link checkConnection}. */
export interface ConnectionCheckOptions {
  readonly provider: string;
  readonly model: string;
  readonly mode: AgentAuthSelection['mode'];
  readonly authPath: string;
  readonly modelsPath: string;
  /** A store to check instead of the file, for a key that is not saved yet. */
  readonly credentials?: CredentialStore;
  /** Secrets known before Pi resolves one, such as a key just typed. */
  readonly knownSecrets?: readonly string[];
  readonly homeDir?: string;
  readonly timeoutMs?: number;
  /** The caller's cancellation. It rejects the check instead of ending in a status. */
  readonly signal?: AbortSignal;
  readonly createModelRuntime?: ModelRuntimeFactory;
}

type Outcome = { readonly status: ConnectionStatus; readonly message?: string };

/** Reject as soon as a signal fires, so an operation that ignores it cannot hold the check open. */
function untilAborted(signal: AbortSignal): { readonly promise: Promise<never>; stop(): void } {
  let onAbort: () => void = () => undefined;
  const promise = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'));
    if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true });
  });
  promise.catch(() => undefined);
  return { promise, stop: () => signal.removeEventListener('abort', onAbort) };
}

/** Resolve the credential and send the message. */
async function attempt(options: ConnectionCheckOptions, signal: AbortSignal, secrets: string[]): Promise<Outcome> {
  const runtime = await openPiRuntime({ ...options, signal });
  try {
    const { resolved, secrets: found } = await resolveSecrets(runtime, options.provider, options.authPath, signal);
    secrets.push(...found);
    if (!resolved) return { status: 'no_credential' };
    const model = runtime.getModel(options.provider, options.model);
    if (model === undefined) return { status: 'model_unknown' };
    const reply = await runtime.completeSimple(
      model,
      { systemPrompt: 'Reply with the word OK.', messages: [{ role: 'user', content: 'Say OK.', timestamp: Date.now() }] },
      { maxTokens: 16, maxRetries: 0, signal },
    );
    if (reply.stopReason === 'aborted') return { status: 'temporary', ...(reply.errorMessage ? { message: reply.errorMessage } : {}) };
    if (reply.stopReason === 'error') return { status: statusOfMessage(reply.errorMessage), ...(reply.errorMessage ? { message: reply.errorMessage } : {}) };
    return { status: 'works' };
  } finally { await disposeRuntime(runtime, () => undefined); }
}

/** Word an outcome. Only the technical message comes from Pi, and it is sanitized. */
function respond(options: ConnectionCheckOptions, outcome: Outcome, secrets: readonly string[]): ConnectionCheckResponse {
  const base = { provider: options.provider, model: options.model };
  if (outcome.status === 'works') return { status: 'works', code: null, message: CONNECTION_WORKS_MESSAGE, ...base };
  const problem = describeProviderProblem(outcome.status);
  const sanitizer = createSanitizer({ knownSecrets: secrets, maxTextLength: MAX_TECHNICAL_CHARS, ...(options.homeDir !== undefined ? { homeDir: options.homeDir } : {}) });
  return {
    status: problem.status, code: problem.code, message: `${problem.headline} ${problem.message}`, ...base,
    ...(outcome.message ? { technicalMessage: sanitizer.sanitizeText(outcome.message) } : {}),
  };
}

/**
 * Check whether the AI service accepts a request.
 *
 * @param options The provider, the model, and where the credential is.
 * @returns The status with the application's own wording.
 * @throws The caller's abort reason when `signal` fires.
 * @example (await checkConnection({ provider, model, mode: 'managed', authPath, modelsPath })).status
 */
export async function checkConnection(options: ConnectionCheckOptions): Promise<ConnectionCheckResponse> {
  options.signal?.throwIfAborted();
  const secrets = [...(options.knownSecrets ?? []), ...storedTokens(options.provider, options.authPath)];
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(new Error('The check took too long.')), options.timeoutMs ?? CONNECTION_CHECK_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline.signal]) : deadline.signal;
  const aborted = untilAborted(signal);
  try {
    const running = attempt(options, signal, secrets);
    running.catch(() => undefined);
    const outcome = await Promise.race([running, aborted.promise]);
    options.signal?.throwIfAborted();
    return respond(options, outcome, secrets);
  } catch (cause) {
    options.signal?.throwIfAborted();
    const message = cause instanceof Error ? cause.message : String(cause);
    return respond(options, { status: deadline.signal.aborted ? 'temporary' : statusOfCause(cause), message }, secrets);
  } finally {
    clearTimeout(timer);
    aborted.stop();
  }
}
