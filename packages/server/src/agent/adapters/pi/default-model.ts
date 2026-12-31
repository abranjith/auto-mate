/**
 * Choosing a first model without a list of our own (FEAT-116 TASK-001).
 *
 * In order: the model already chosen, Pi's recommendation for the provider, and
 * the model Pi itself would start with. When none belongs to the provider, the
 * person picks. The first model of a list is never taken silently: it can be an
 * old or a costly one.
 */

import { SessionManager, createAgentSession, type ModelRuntime } from '@earendil-works/pi-coding-agent';
import type { PiEnvironment } from './environment';

/** Provider and model coordinates. */
export interface ModelChoice { readonly provider: string; readonly model: string }

/** Ask Pi which model it would start with. The test seam that keeps the SDK session out of unit tests. */
export type StartingModelLookup = (environment: PiEnvironment) => Promise<ModelChoice | null>;

/**
 * Read the model Pi starts a session with when none is named. Nothing is sent and nothing is written.
 *
 * @param environment The pinned environment whose credentials decide the choice.
 * @returns Pi's choice, or null when Pi has none.
 * @example await piStartingModel(environment)
 */
export const piStartingModel: StartingModelLookup = async (environment) => {
  const { session } = await createAgentSession({
    cwd: environment.agentDir,
    agentDir: environment.agentDir,
    modelRuntime: environment.modelRuntime,
    noTools: 'all',
    tools: [],
    resourceLoader: environment.resourceLoader,
    sessionManager: SessionManager.inMemory(environment.agentDir),
    settingsManager: environment.settingsManager,
  });
  try { return session.model ? { provider: session.model.provider, model: session.model.id } : null; }
  finally { session.dispose(); }
};

/**
 * Choose the model to start with for one provider.
 *
 * @param runtime The runtime that knows the provider's models.
 * @param provider Provider key.
 * @param current The model chosen so far, if any.
 * @param starting The model Pi itself starts with, if known.
 * @returns A model id of that provider, or null when the person has to pick.
 * @example suggestModel(runtime, provider, config, await piStartingModel(environment))
 */
export function suggestModel(runtime: Pick<ModelRuntime, 'getProviders' | 'getModels'>, provider: string, current: ModelChoice | null, starting: ModelChoice | null): string | null {
  const known = new Set(runtime.getModels(provider).map((model) => model.id));
  const recommended = runtime.getProviders().find((entry) => entry.id === provider)?.getDefaultModelId?.();
  const candidates = [current?.provider === provider ? current.model : undefined, recommended, starting?.provider === provider ? starting.model : undefined];
  return candidates.find((id) => id !== undefined && known.has(id)) ?? null;
}
