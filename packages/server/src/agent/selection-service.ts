/**
 * Choosing which sign-in, provider, and model Auto-Mate uses (FEAT-116).
 *
 * Switching never removes a sign-in: it only changes which one is used. The
 * person's own Pi sign-in is used only after one explicit request.
 */

import {
  AgentModelNotFoundError, DEFAULT_AGENT_CONFIG, ValidationError, describeProviderProblem,
  type AgentAuthSelection, type AgentConfig, type ConnectionCheckResponse, type PersonalSignInResponse, type UseSignInRequest, type UseSignInResponse,
} from '@automate/core';
import type { Logger } from 'pino';
import type { AgentConfigStore } from './config/agent-config-store';
import type { ProviderCatalogEntry, ProviderConnection } from './provider-connection';

/** Dependencies for {@link SelectionService}. */
export interface SelectionServiceDependencies {
  readonly configStore: AgentConfigStore;
  readonly connection: ProviderConnection;
  /** Called with every check, so readiness and setup can follow. */
  readonly onCheck: (check: ConnectionCheckResponse) => void;
  /** Called when the provider, model, or sign-in changed. */
  readonly onChange: () => void;
  readonly logger: Logger;
}

/** Which side a sign-in belongs to: what Pi already has, or Auto-Mate's own. */
type Side = 'pi' | 'separate';

/** Finds, switches, and checks the sign-in in use. */
export class SelectionService {
  constructor(private readonly deps: SelectionServiceDependencies) {}

  /**
   * On a new installation, use a credential Pi already finds without asking.
   *
   * The person's own Pi sign-in is not looked at here. A failure is logged and
   * the application starts without a selection.
   *
   * @returns True when a selection was saved.
   * @example await selection.adoptStartingChoice()
   */
  async adoptStartingChoice(): Promise<boolean> {
    try {
      if (this.deps.configStore.load() !== null) return false;
      const choice = await this.deps.connection.startingChoice();
      if (choice === null) return false;
      this.deps.configStore.save({ ...DEFAULT_AGENT_CONFIG, provider: choice.provider, model: choice.model });
      return true;
    } catch (cause) {
      this.deps.logger.warn({ err: cause instanceof Error ? cause.name : 'unknown' }, 'the AI service could not be chosen at startup');
      return false;
    }
  }

  /** The auth selection for the person's own Pi sign-in, keeping a file they chose earlier. */
  private personalAuth(current: AgentConfig | null): AgentAuthSelection {
    return current?.auth.mode === 'personal-pi' ? current.auth : { mode: 'personal-pi' };
  }

  /** Whether the person signed in with Pi on this computer. @returns The providers by name; never a path or a secret. @example (await selection.findPersonal()).found */
  async findPersonal(): Promise<PersonalSignInResponse> {
    const providers = await this.deps.connection.findPersonalSignIn(this.personalAuth(this.deps.configStore.load()));
    return { found: providers.length > 0, providers: providers.map(({ id, label }) => ({ id, label })) };
  }

  /** Use what Pi already has: the person's own sign-in and environment variables. @param request An optional provider and model. @returns What happened, or what the person still has to choose. @example await selection.usePersonal({}) */
  usePersonal(request: UseSignInRequest): Promise<UseSignInResponse> { return this.use('pi', request); }

  /** Use the sign-in saved for Auto-Mate. @param request An optional provider and model. @returns What happened, or what the person still has to choose. @example await selection.useSeparate({}) */
  useSeparate(request: UseSignInRequest): Promise<UseSignInResponse> { return this.use('separate', request); }

  private async use(side: Side, request: UseSignInRequest): Promise<UseSignInResponse> {
    const current = this.deps.configStore.load();
    const auth: AgentAuthSelection = side === 'pi' ? this.personalAuth(current) : { mode: 'managed' };
    const catalog = await this.deps.connection.catalog(auth, current);
    // Auto-Mate's own store also sees environment variables, but those belong to the other side.
    const available = catalog.filter((entry) => entry.credentialAvailable && (side === 'pi' || entry.credentialSource === 'managed'));
    const entry = this.pickProvider(available, request.provider, current);
    const providers = available.map(({ id, label }) => ({ id, label }));
    if (!entry) return { outcome: 'choose_provider', providers, provider: null, check: null };
    const model = this.pickModel(entry, request.model);
    if (model === null) return { outcome: 'choose_model', providers, provider: entry.id, check: null };
    this.deps.configStore.save({ ...DEFAULT_AGENT_CONFIG, ...current, provider: entry.id, model, auth });
    this.deps.onChange();
    this.deps.logger.info({ provider: entry.id, signIn: side }, 'sign-in switched');
    return { outcome: 'used', providers, provider: entry.id, check: await this.check() };
  }

  /** The named provider, else the current one, else the only one. */
  private pickProvider(available: readonly ProviderCatalogEntry[], requested: string | undefined, current: AgentConfig | null): ProviderCatalogEntry | undefined {
    if (requested === undefined) return available.find(({ id }) => id === current?.provider) ?? (available.length === 1 ? available[0] : undefined);
    const entry = available.find(({ id }) => id === requested);
    if (!entry) throw new ValidationError('That AI service has no sign-in here. Choose another one.');
    return entry;
  }

  private pickModel(entry: ProviderCatalogEntry, requested: string | undefined): string | null {
    if (requested === undefined) return entry.suggestedModel;
    if (!entry.models.some(({ id }) => id === requested)) throw new AgentModelNotFoundError();
    return requested;
  }

  /** Check the sign-in in use with one very short message. @returns The status in plain words. @example (await selection.check()).status */
  async check(): Promise<ConnectionCheckResponse> {
    const config = this.deps.configStore.load();
    const result = config ? await this.deps.connection.check(config) : noSelection();
    this.deps.logger.info({ status: result.status, provider: result.provider }, 'connection checked');
    this.deps.onCheck(result);
    return result;
  }
}

/** The result of a check when nobody has chosen a provider. */
function noSelection(): ConnectionCheckResponse {
  const { status, code, headline, message } = describeProviderProblem('no_credential');
  return { status, code, message: `${headline} ${message}`, provider: null, model: null };
}
