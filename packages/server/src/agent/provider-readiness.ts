/**
 * One answer to "can a request for the AI start?" (FEAT-116 TASK-008).
 *
 * What is remembered lives in memory only: after a restart the first check or
 * run decides again. A temporary problem never counts, because waiting fixes it.
 */

import { AgentAuthUnavailableError, providerProblemForCode, type AgentProvider, type AgentSession, type ConnectionStatus, type ProviderReadiness as ReadinessResponse } from '@automate/core';
import type { AgentConfigStore } from './config/agent-config-store';
import type { ProviderConnection } from './provider-connection';

/** Dependencies for {@link ProviderReadiness}. */
export interface ProviderReadinessDependencies {
  readonly configStore: Pick<AgentConfigStore, 'load'>;
  readonly connection: Pick<ProviderConnection, 'credentialSource'>;
  readonly now?: () => Date;
}

/** Remembers how the last check or run ended, and asks Pi whether a credential exists. */
export class ProviderReadiness {
  private last: { readonly status: ConnectionStatus; readonly at: string } | null = null;

  constructor(private readonly deps: ProviderReadinessDependencies) {}

  /** Remember how a check or a run ended. @param status The outcome; a temporary problem changes nothing. @example readiness.record('works') */
  record(status: ConnectionStatus): void {
    if (status === 'temporary') return;
    this.last = { status, at: (this.deps.now ?? (() => new Date()))().toISOString() };
  }

  /** Forget the last outcome, because the sign-in or the selection changed. @example readiness.clear() */
  clear(): void { this.last = null; }

  /** The current state. @returns `unconfigured` without a usable credential, `failing` after an open problem, otherwise `ready`. @example (await readiness.current()).status */
  async current(): Promise<ReadinessResponse> {
    const config = this.deps.configStore.load();
    const source = config ? await this.deps.connection.credentialSource(config.provider, config.auth) : 'unavailable';
    const checkedAt = this.last?.at ?? null;
    if (source === 'unavailable') return { status: 'unconfigured', problem: 'no_credential', checkedAt };
    const problem = this.last === null || this.last.status === 'works' || this.last.status === 'no_credential' ? null : this.last.status;
    return { status: problem === null ? 'ready' : 'failing', problem, checkedAt };
  }

  /** Refuse to go on without a connection. @throws AgentAuthUnavailableError before anything is written. @example await readiness.assertConfigured() */
  async assertConfigured(): Promise<void> {
    if ((await this.current()).status === 'unconfigured') throw new AgentAuthUnavailableError();
  }
}

/** Watch one session's runs and report how each ended. */
function observeSession(session: AgentSession, record: (status: ConnectionStatus) => void): AgentSession {
  return {
    id: session.id, logPath: session.logPath, authSource: session.authSource,
    subscribe: (listener) => session.subscribe(listener),
    abort: () => session.abort(),
    close: () => session.close(),
    run: async (prompt) => {
      let code: string | null = null;
      const stop = session.subscribe((event) => { if (event.type === 'failed') code = event.error.code; });
      try {
        const result = await session.run(prompt);
        const problem = providerProblemForCode(code);
        if (problem) record(problem.status);
        else if (result.outcome === 'completed') record('works');
        return result;
      } finally { stop(); }
    },
  };
}

/**
 * Wrap a provider so every run updates the readiness.
 *
 * @param provider The provider that opens the sessions.
 * @param readiness Receives each outcome.
 * @returns A provider that behaves the same.
 * @example observeProvider(createAgentProvider(deps), readiness)
 */
export function observeProvider(provider: AgentProvider, readiness: Pick<ProviderReadiness, 'record'>): AgentProvider {
  const record = (status: ConnectionStatus) => readiness.record(status);
  return {
    open: async (options) => {
      try { return observeSession(await provider.open(options), record); }
      catch (cause) {
        const code = typeof cause === 'object' && cause !== null && 'code' in cause && typeof cause.code === 'string' ? cause.code : null;
        const problem = providerProblemForCode(code);
        if (problem) record(problem.status);
        throw cause;
      }
    },
  };
}
