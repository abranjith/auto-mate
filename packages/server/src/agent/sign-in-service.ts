/**
 * One sign-in at a time, driven by Pi's questions (FEAT-116 TASK-003 and TASK-004).
 *
 * The page reads a state once a second and answers questions. Answers are held
 * in memory until the sign-in ends, are never part of the state, and are never
 * logged. No provider has its own code path here.
 */

import { randomUUID } from 'node:crypto';
import {
  AutoMateError, DEFAULT_AGENT_CONFIG, ERROR_CODES, MAX_SIGN_IN_ANSWER_CHARS, ValidationError, createSanitizer,
  type ConnectionCheckResponse, type RemoveCredentialResponse, type SignInNotice, type SignInPhase, type SignInQuestion, type SignInState, type StartSignInRequest,
} from '@automate/core';
import type { Logger } from 'pino';
import type { AgentConfigStore } from './config/agent-config-store';
import type { ProviderCatalogEntry, ProviderConnection, SignInPrompt } from './provider-connection';

/** How long one sign-in may take, because some of Pi's have no limit of their own. */
export const SIGN_IN_TIME_LIMIT_MS = 20 * 60_000;
/** How long starting waits for Pi's first question, so the page can show it at once. Later ones arrive by polling. */
const FIRST_STEP_WAIT_MS = 5_000;
/** Announcements kept for the page; older ones are dropped. */
const MAX_NOTICES = 20;
const MAX_TECHNICAL_CHARS = 2_000;

/** Dependencies for {@link SignInService}. */
export interface SignInServiceDependencies {
  readonly connection: ProviderConnection;
  readonly configStore: AgentConfigStore;
  /** Close the folder with the saved sign-in to other accounts. False when that did not work. */
  readonly restrictKeyFolder: () => Promise<boolean>;
  readonly onCheck: (check: ConnectionCheckResponse) => void;
  readonly onChange: () => void;
  readonly logger: Logger;
  readonly timeLimitMs?: number;
  readonly now?: () => number;
}

/** Why a sign-in was stopped from outside. */
class SignInStopped extends Error {
  constructor(readonly phase: 'cancelled' | 'expired') { super(phase); }
}

interface OpenQuestion { readonly view: SignInQuestion; readonly settle: (value: string) => void }

/** The one sign-in in progress, or the last one that ended. */
interface ActiveSignIn {
  readonly id: string;
  readonly request: StartSignInRequest;
  readonly entry: ProviderCatalogEntry;
  readonly controller: AbortController;
  readonly expiresAt: string;
  phase: SignInPhase;
  question: OpenQuestion | null;
  notices: SignInNotice[];
  check: ConnectionCheckResponse | null;
  error: SignInState['error'];
  permissionsRestricted: boolean;
  /** Continue after a refused key, when the person asks for it. */
  saveAnyway: (() => void) | null;
  /** Everything typed so far, kept only to scrub Pi's messages. Emptied when the sign-in ends. */
  secrets: string[];
  hadChoice: boolean;
  /** Called once there is something to show. */
  onFirstStep: () => void;
  done: Promise<void>;
}

/** Runs Pi's sign-in in the background and turns it into a state the page can show. */
export class SignInService {
  private active: ActiveSignIn | null = null;

  constructor(private readonly deps: SignInServiceDependencies) {}

  /** Begin a sign-in, ending any other one. @param request The provider, the method, and an optional model. @returns The first state. @throws ValidationError for an unknown provider, method, or model. @example await signIns.start({ provider, method: 'api_key' }) */
  async start(request: StartSignInRequest): Promise<SignInState> {
    const entry = (await this.deps.connection.catalog({ mode: 'managed' }, this.deps.configStore.load())).find(({ id }) => id === request.provider);
    if (!entry) throw new ValidationError('That AI service is not available. Choose another one.');
    if (!entry.signIn.some(({ method }) => method === request.method)) throw new ValidationError('That AI service cannot be signed in to this way.');
    if (request.model !== undefined && !entry.models.some(({ id }) => id === request.model)) throw new ValidationError('That AI model is not available. Choose another one.');
    const previous = this.active;
    previous?.controller.abort(new SignInStopped('cancelled'));
    const limit = this.deps.timeLimitMs ?? SIGN_IN_TIME_LIMIT_MS;
    const active: ActiveSignIn = {
      id: randomUUID(), request, entry, controller: new AbortController(), expiresAt: new Date((this.deps.now ?? Date.now)() + limit).toISOString(),
      phase: 'waiting', question: null, notices: [], check: null, error: null, permissionsRestricted: true, saveAnyway: null, secrets: [], hadChoice: false, onFirstStep: () => undefined, done: Promise.resolve(),
    };
    this.active = active;
    const firstStep = new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, FIRST_STEP_WAIT_MS);
      active.onFirstStep = () => { clearTimeout(timer); resolve(); };
    });
    this.deps.logger.info({ provider: request.provider, method: request.method }, 'sign-in started');
    // The earlier one must let go first: some sign-ins listen on a fixed port.
    active.done = (previous?.done ?? Promise.resolve()).then(() => this.run(active, limit));
    await firstStep;
    return this.view(active);
  }

  /** The sign-in in progress or the last one. @returns Null when there is none, for example after a restart. @example signIns.current()?.phase */
  current(): SignInState | null { return this.active ? this.view(this.active) : null; }

  /** Answer Pi's question. @param id The sign-in. @param questionId The question on screen. @param value What the person typed or chose. @returns The state after it. @throws ValidationError without repeating the value. @example await signIns.answer(id, questionId, value) */
  async answer(id: string, questionId: string, value: string): Promise<SignInState> {
    const active = this.find(id);
    const { question } = active;
    if (question?.view.id !== questionId) throw new ValidationError('That question is no longer open. Answer the one on the page.');
    const answer = checkAnswer(question.view, value);
    if (question.view.type !== 'select') active.secrets.push(answer);
    question.settle(answer);
    await new Promise((resolve) => setImmediate(resolve));
    return this.view(active);
  }

  /** Save a key the AI service refused. @param id The sign-in. @returns The state after it. @throws ValidationError when there is nothing to save. @example await signIns.saveAnyway(id) */
  async saveAnyway(id: string): Promise<SignInState> {
    const active = this.find(id);
    if (active.saveAnyway === null) throw new ValidationError('There is no key waiting to be saved. Enter it again.');
    active.saveAnyway();
    await active.done;
    return this.view(active);
  }

  /** Stop a sign-in. Safe to repeat. @param id The sign-in. @returns The final state. @example await signIns.cancel(id) */
  async cancel(id: string): Promise<SignInState> {
    const active = this.find(id);
    await this.stop(active, 'cancelled');
    return this.view(active);
  }

  /** Remove the separate sign-in of one provider. @param provider Provider key. @returns Whether there was one, and what still supplies a sign-in. @example await signIns.remove(provider) */
  async remove(provider: string): Promise<RemoveCredentialResponse> {
    const result = await this.deps.connection.removeCredential(provider);
    this.deps.onChange();
    this.deps.logger.info({ provider, removed: result.removed }, 'sign-in removed');
    return result;
  }

  /** End the open sign-in before the server stops. @example await signIns.close() */
  close(): Promise<void> { return this.stop(this.active, 'cancelled'); }

  private find(id: string): ActiveSignIn {
    if (this.active?.id !== id) throw new AutoMateError(ERROR_CODES.NOT_FOUND, 'This sign-in has ended. Start it again.');
    return this.active;
  }

  private async stop(active: ActiveSignIn | null, phase: 'cancelled' | 'expired'): Promise<void> {
    active?.controller.abort(new SignInStopped(phase));
    await active?.done;
  }

  /** Run one sign-in to its end. Never rejects: every ending is a phase. */
  private async run(active: ActiveSignIn, limitMs: number): Promise<void> {
    const timer = setTimeout(() => active.controller.abort(new SignInStopped('expired')), limitMs);
    try {
      if (active.request.method === 'api_key') await this.runKey(active);
      else await this.runAccount(active);
      active.phase = 'saved';
    } catch (cause) {
      const { reason } = active.controller.signal;
      if (reason instanceof SignInStopped) active.phase = reason.phase;
      else this.fail(active, cause);
    } finally {
      clearTimeout(timer);
      active.question = null;
      active.saveAnyway = null;
      active.secrets = [];
      active.onFirstStep();
      this.deps.logger.info({ provider: active.request.provider, method: active.request.method, outcome: active.phase }, 'sign-in ended');
    }
  }

  /** Check a key first and save it second, so a mistyped one never replaces a working one. */
  private async runKey(active: ActiveSignIn): Promise<void> {
    const { signal } = active.controller;
    const key = await this.deps.connection.tryKey(this.callbacks(active));
    const model = active.request.model ?? key.suggestedModel ?? await this.askModel(active);
    active.phase = 'checking';
    const check = await key.check(model, signal);
    active.check = check;
    if (check.status === 'refused' || check.status === 'no_credential') await this.waitForSaveAnyway(active);
    await key.save(signal);
    await this.adopt(active, model);
    this.deps.onCheck(check);
  }

  /** Pi saves an account as soon as the AI service accepts it, so the check comes after. */
  private async runAccount(active: ActiveSignIn): Promise<void> {
    await this.deps.connection.signInWithAccount(this.callbacks(active));
    active.permissionsRestricted = await this.deps.restrictKeyFolder();
    this.deps.onChange();
    const { provider } = active.request;
    const entries = await this.deps.connection.catalog({ mode: 'managed' }, this.deps.configStore.load());
    const model = active.request.model ?? entries.find(({ id }) => id === provider)?.suggestedModel ?? await this.askModel(active);
    active.phase = 'checking';
    await this.adopt(active, model);
    active.check = await this.deps.connection.check({ provider, model, auth: { mode: 'managed' } }, active.controller.signal);
    this.deps.onCheck(active.check);
  }

  /** Use the saved sign-in from now on. */
  private async adopt(active: ActiveSignIn, model: string): Promise<void> {
    active.permissionsRestricted = await this.deps.restrictKeyFolder();
    this.deps.configStore.save({ ...DEFAULT_AGENT_CONFIG, ...this.deps.configStore.load(), provider: active.request.provider, model, auth: { mode: 'managed' } });
    this.deps.onChange();
    this.deps.logger.info({ provider: active.request.provider, method: active.request.method }, 'sign-in saved');
  }

  /** What Pi calls while it signs in. */
  private callbacks(active: ActiveSignIn) {
    return {
      provider: active.request.provider,
      method: active.request.method,
      signal: active.controller.signal,
      ask: (prompt: SignInPrompt, signal: AbortSignal) => { if (prompt.type === 'select') active.hadChoice = true; return this.ask(active, prompt, signal); },
      announce: (notice: SignInNotice) => {
        // Only the latest progress line says anything; the others stay until the sign-in ends.
        const kept = notice.type === 'progress' ? active.notices.filter(({ type }) => type !== 'progress') : active.notices;
        active.notices = [...kept, notice].slice(-MAX_NOTICES);
        if (notice.type === 'auth_url' || notice.type === 'device_code') active.onFirstStep();
      },
    };
  }

  /** Put one question on the page and wait for its answer. It is withdrawn when `signal` fires. */
  private ask(active: ActiveSignIn, prompt: SignInPrompt, signal: AbortSignal, phase: SignInPhase = prompt.type === 'manual_code' ? 'waiting' : 'question'): Promise<string> {
    return new Promise((resolve, reject) => {
      const finish = (): void => {
        signal.removeEventListener('abort', onAbort);
        if (active.question === question) { active.question = null; active.phase = 'waiting'; }
      };
      const onAbort = (): void => { finish(); reject(signal.reason instanceof Error ? signal.reason : new Error('The question was withdrawn.')); };
      const question: OpenQuestion = { view: { ...prompt, id: randomUUID() }, settle: (value) => { finish(); resolve(value); } };
      if (signal.aborted) { onAbort(); return; }
      signal.addEventListener('abort', onAbort, { once: true });
      active.question = question;
      active.phase = phase;
      active.onFirstStep();
    });
  }

  /** Ask for the model when Pi suggests none. The list and its names are Pi's. */
  private askModel(active: ActiveSignIn): Promise<string> {
    return this.ask(active, { type: 'select', message: 'Which AI model should Auto-Mate use?', options: active.entry.models.map(({ id, label }) => ({ id, label })) }, active.controller.signal, 'choose_model');
  }

  private waitForSaveAnyway(active: ActiveSignIn): Promise<void> {
    const { signal } = active.controller;
    return new Promise((resolve, reject) => {
      const onAbort = (): void => { reject(signal.reason as Error); };
      signal.addEventListener('abort', onAbort, { once: true });
      active.saveAnyway = () => { signal.removeEventListener('abort', onAbort); active.saveAnyway = null; active.phase = 'checking'; resolve(); };
      active.phase = 'not_saved';
      if (signal.aborted) onAbort();
    });
  }

  /** Explain an unexpected end in the application's own words. Pi's message is kept for technical details. */
  private fail(active: ActiveSignIn, cause: unknown): void {
    active.phase = 'failed';
    const known = cause instanceof AutoMateError;
    const text = createSanitizer({ knownSecrets: active.secrets, maxTextLength: MAX_TECHNICAL_CHARS }).sanitizeText(cause instanceof Error ? cause.message : String(cause));
    active.error = {
      code: known ? cause.code : ERROR_CODES.CONNECTION_ERROR,
      message: known ? cause.message : `The sign-in did not finish. Try again.${active.hadChoice ? ' Another way to sign in may work.' : ''}`,
      ...(known || text === '' ? {} : { technicalMessage: text }),
    };
    this.deps.logger.warn({ provider: active.request.provider, code: active.error.code }, 'sign-in failed');
  }

  private view(active: ActiveSignIn): SignInState {
    return {
      id: active.id, provider: active.request.provider, method: active.request.method, phase: active.phase,
      question: active.question?.view ?? null, notices: active.notices, expiresAt: active.expiresAt,
      check: active.check, error: active.error, permissionsRestricted: active.permissionsRestricted,
    };
  }
}

/** Accept an answer or say what is wrong with it. The message never repeats the value. */
function checkAnswer(question: SignInQuestion, value: string): string {
  if (question.type === 'select') {
    if (!question.options?.some(({ id }) => id === value)) throw new ValidationError('Choose one of the options.');
    return value;
  }
  const answer = value.trim();
  if (answer === '') throw new ValidationError('This cannot be empty.');
  if (answer.length > MAX_SIGN_IN_ANSWER_CHARS) throw new ValidationError(`This is too long. The most Auto-Mate accepts is ${MAX_SIGN_IN_ANSWER_CHARS.toLocaleString('en-US')} characters.`);
  // eslint-disable-next-line no-control-regex -- control characters are exactly what is refused
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(answer)) throw new ValidationError('This has a line break or a hidden character in it. Copy it again, on one line.');
  return answer;
}
