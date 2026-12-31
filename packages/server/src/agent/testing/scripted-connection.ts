/**
 * A scripted `ProviderConnection` for route, service, and browser tests
 * (FEAT-116). It holds credentials in memory, asks one question for a key, and
 * reaches neither Pi nor the network. A check's answer is whatever was scripted.
 */

import { CONNECTION_WORKS_MESSAGE, describeProviderProblem, type AgentAuthSource, type ConnectionCheckResponse, type ConnectionStatus } from '@automate/core';
import type { ProviderCatalogEntry, ProviderConnection, ProviderSelection, SignInRequest } from '../provider-connection';

/** One scripted provider with two models. @param patch What differs. @returns The entry. @example catalogEntry({ id: 'other' }) */
export function catalogEntry(patch: Partial<ProviderCatalogEntry> = {}): ProviderCatalogEntry {
  return {
    id: 'acme', label: 'Acme AI', credentialAvailable: false, credentialSource: 'unavailable',
    signIn: [{ method: 'oauth', label: 'Sign in with Acme' }, { method: 'api_key', label: 'Acme API key' }],
    models: [{ id: 'acme-small', label: 'Acme Small' }, { id: 'acme-large', label: 'Acme Large' }], suggestedModel: 'acme-small',
    ...patch,
  };
}

/** The response of a check that ended in one status. @param status The status. @param provider Provider key. @param model Model id. @returns The response. @example checkResponse('works') */
export function checkResponse(status: ConnectionStatus, provider = 'acme', model = 'acme-small'): ConnectionCheckResponse {
  if (status === 'works') return { status, code: null, message: CONNECTION_WORKS_MESSAGE, provider, model };
  const problem = describeProviderProblem(status);
  return { status, code: problem.code, message: `${problem.headline} ${problem.message}`, provider, model };
}

/** What a scripted connection starts with. */
export interface ScriptedConnectionOptions {
  readonly entries?: readonly ProviderCatalogEntry[];
  /** Providers the person signed in to with Pi. */
  readonly personal?: readonly string[];
  /** Providers an environment variable supplies a key for. */
  readonly environment?: readonly string[];
  readonly starting?: { readonly provider: string; readonly model: string } | null;
  /** Replace the account sign-in, which otherwise succeeds at once. */
  readonly accountSignIn?: (request: SignInRequest) => Promise<void>;
}

/** A connection whose state a test can read and change. */
export class ScriptedConnection implements ProviderConnection {
  /** Providers with a sign-in in Auto-Mate's own store. */
  readonly saved = new Set<string>();
  readonly personal: Set<string>;
  readonly environment: Set<string>;
  /** Every request sent to the AI service: a saved selection, or a key that was tried. */
  readonly checks: (ProviderSelection | { readonly key: string; readonly model: string })[] = [];
  /** The answer to a check. Change it between steps. */
  answer: (key?: string) => ConnectionStatus = () => 'works';
  /** Extra work before a check answers, for example to hold it open. */
  beforeCheck: (signal?: AbortSignal) => Promise<void> = () => Promise.resolve();
  entries: readonly ProviderCatalogEntry[];
  starting: { readonly provider: string; readonly model: string } | null;

  constructor(private readonly options: ScriptedConnectionOptions = {}) {
    this.entries = options.entries ?? [catalogEntry()];
    this.personal = new Set(options.personal);
    this.environment = new Set(options.environment);
    this.starting = options.starting ?? null;
  }

  private source(provider: string, mode: 'managed' | 'personal-pi'): AgentAuthSource | 'unavailable' {
    if ((mode === 'managed' ? this.saved : this.personal).has(provider)) return mode;
    return this.environment.has(provider) ? 'environment' : 'unavailable';
  }

  catalog: ProviderConnection['catalog'] = (auth) => Promise.resolve(this.entries.map((entry) => {
    const credentialSource = this.source(entry.id, auth.mode);
    return { ...entry, credentialSource, credentialAvailable: credentialSource !== 'unavailable' };
  }));
  findPersonalSignIn: ProviderConnection['findPersonalSignIn'] = () => Promise.resolve(this.entries.filter(({ id }) => this.personal.has(id)).map(({ id, label }) => ({ id, label })));
  startingChoice: ProviderConnection['startingChoice'] = () => Promise.resolve(this.starting);
  credentialSource: ProviderConnection['credentialSource'] = (provider, auth) => Promise.resolve(this.source(provider, auth.mode));

  check: ProviderConnection['check'] = async (selection, signal) => {
    this.checks.push(selection);
    await this.beforeCheck(signal);
    const status = this.source(selection.provider, selection.auth.mode) === 'unavailable' ? 'no_credential' : this.answer();
    return checkResponse(status, selection.provider, selection.model);
  };

  tryKey: ProviderConnection['tryKey'] = async (request) => {
    const key = await request.ask({ type: 'secret', message: 'Enter Acme API key' }, request.signal);
    return {
      suggestedModel: this.entries.find(({ id }) => id === request.provider)?.suggestedModel ?? null,
      check: async (model, signal) => {
        this.checks.push({ key, model });
        await this.beforeCheck(signal);
        signal.throwIfAborted();
        return checkResponse(this.answer(key), request.provider, model);
      },
      save: (signal) => { signal.throwIfAborted(); this.saved.add(request.provider); return Promise.resolve(); },
    };
  };

  signInWithAccount: ProviderConnection['signInWithAccount'] = async (request) => {
    await this.options.accountSignIn?.(request);
    request.signal.throwIfAborted();
    this.saved.add(request.provider);
  };

  removeCredential: ProviderConnection['removeCredential'] = (provider) => Promise.resolve({ removed: this.saved.delete(provider), remainingSource: this.environment.has(provider) ? 'environment' : null });
}
