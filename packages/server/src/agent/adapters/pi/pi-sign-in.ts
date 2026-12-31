/**
 * Pi's sign-in, driven by a person's answers (FEAT-116 TASK-003 and TASK-004).
 *
 * Nothing here knows any provider. Pi asks its questions and announces what it
 * does; this module turns both into the application's own shapes.
 */

import { CredentialSynchronizationError, type ModelRuntime } from '@earendil-works/pi-coding-agent';
import type { AuthEvent, AuthPrompt } from '@earendil-works/pi-ai';
import type { SignInMethod, SignInNotice } from '@automate/core';
import type { SignInPrompt, SignInRequest } from '../../provider-connection';

/** The name Auto-Mate gives itself in a sign-in that asks for one. */
const AGENT_NAME = 'Auto-Mate';

/** One answered question, kept in memory so the same sign-in can be repeated on the real store. */
export interface AnsweredPrompt { readonly type: AuthPrompt['type']; readonly value: string }

/**
 * Write a key so Pi reads it back exactly as typed.
 *
 * In Pi's file a leading `!` runs a command and `$NAME` is replaced from the
 * environment. `$$` and `$!` stand for the plain characters.
 *
 * @param value The key as typed.
 * @returns The value to store.
 * @example escapeStoredKey('!echo x') // '$!echo x'
 */
export function escapeStoredKey(value: string): string {
  const escaped = value.replaceAll('$', '$$$$');
  return escaped.startsWith('!') ? `$${escaped}` : escaped;
}

/** Keep a link only when it is `https`, so nothing else can become clickable. */
export function httpsOnly(url: string): string | null {
  try { return new URL(url).protocol === 'https:' ? url : null; }
  catch { return null; }
}

/** Turn one of Pi's announcements into the shape the page shows. */
function toNotice(event: AuthEvent, now: () => number): SignInNotice {
  switch (event.type) {
    case 'auth_url':
      return { type: 'auth_url', url: httpsOnly(event.url), ...(event.instructions ? { instructions: event.instructions } : {}) };
    case 'device_code':
      return { type: 'device_code', userCode: event.userCode, url: httpsOnly(event.verificationUri), expiresAt: event.expiresInSeconds ? new Date(now() + event.expiresInSeconds * 1000).toISOString() : null };
    case 'progress':
      return { type: 'progress', message: event.message };
    case 'info':
      return { type: 'info', message: event.message, links: (event.links ?? []).flatMap((link) => { const url = httpsOnly(link.url); return url ? [{ url, label: link.label ?? url }] : []; }) };
  }
}

/** Turn one of Pi's questions into the shape the page shows. */
function toPrompt(prompt: AuthPrompt): SignInPrompt {
  if (prompt.type === 'select') return { type: 'select', message: prompt.message, options: prompt.options.map(({ id, label, description }) => ({ id, label, ...(description ? { description } : {}) })) };
  return { type: prompt.type, message: prompt.message, ...(prompt.placeholder ? { placeholder: prompt.placeholder } : {}) };
}

/** Dependencies for {@link login}. */
export interface LoginDependencies {
  readonly runtime: Pick<ModelRuntime, 'login'>;
  /** A stable id for this installation, created only when a sign-in asks for one. */
  readonly getInstallationId: () => string;
  readonly now?: () => number;
}

/** Run Pi's own sign-in and count it as done once Pi has written the credential. */
async function runLogin(deps: LoginDependencies, provider: string, method: SignInMethod, interaction: Parameters<ModelRuntime['login']>[2]): Promise<void> {
  try { await deps.runtime.login(provider, method, interaction, { getDeviceId: deps.getInstallationId, agentName: AGENT_NAME }); }
  catch (cause) {
    // Pi raises this after the write succeeded, when only its own list of models could not be refreshed.
    if (!(cause instanceof CredentialSynchronizationError)) throw cause;
  }
}

/**
 * Sign in by asking the person each question Pi has.
 *
 * @param deps The runtime whose store receives the credential.
 * @param request The provider, the method, and how to ask and announce.
 * @returns Every answer in order, for repeating the sign-in.
 * @throws Whatever Pi throws, or the abort reason.
 * @example const answers = await login({ runtime, getInstallationId }, request);
 */
export async function login(deps: LoginDependencies, request: SignInRequest): Promise<readonly AnsweredPrompt[]> {
  const answers: AnsweredPrompt[] = [];
  await runLogin(deps, request.provider, request.method, {
    signal: request.signal,
    prompt: async (prompt) => {
      const signal = prompt.signal ? AbortSignal.any([prompt.signal, request.signal]) : request.signal;
      const value = await request.ask(toPrompt(prompt), signal);
      answers.push({ type: prompt.type, value });
      return value;
    },
    notify: (event) => request.announce(toNotice(event, deps.now ?? Date.now)),
  });
  return answers;
}

/**
 * Repeat a sign-in with answers already given, storing each key as plain text.
 *
 * @param deps The runtime whose store receives the credential.
 * @param provider Provider key.
 * @param answers The answers in the order they were given.
 * @param signal The caller's cancellation.
 * @throws Error when Pi asks something it did not ask before.
 * @example await repeatLogin({ runtime, getInstallationId }, provider, answers, signal);
 */
export async function repeatLogin(deps: LoginDependencies, provider: string, answers: readonly AnsweredPrompt[], signal: AbortSignal): Promise<void> {
  const remaining = [...answers];
  await runLogin(deps, provider, 'api_key', {
    signal,
    prompt: (prompt) => {
      const answer = remaining.shift();
      if (answer?.type !== prompt.type) return Promise.reject(new Error('The sign-in asked a different question the second time.'));
      return Promise.resolve(prompt.type === 'secret' ? escapeStoredKey(answer.value) : answer.value);
    },
    notify: () => undefined,
  });
}
