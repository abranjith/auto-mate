/**
 * What Pi reports about its providers (FEAT-102 TASK-009, FEAT-116 TASK-001).
 *
 * Names, sign-in methods, models, and credential sources all come from Pi; this
 * module adds no list and no wording of its own. It makes no network call and
 * never returns a credential VALUE: no field here can hold one, and a test
 * asserts that by pattern-matching the serialized result.
 *
 * An unreadable source is reported as unavailable rather than thrown on: a
 * broken credential store must degrade into an honest "not connected" in the
 * page, not a 500.
 */

import type { ModelRuntime } from '@earendil-works/pi-coding-agent';
import type { Provider } from '@earendil-works/pi-ai';
import type { AgentAuthSelection } from '@automate/core';
import type { ProviderCatalogEntry } from '../../provider-connection';
import { suggestModel, type ModelChoice } from './default-model';
import { resolveAuthSource } from './environment';

/** The subset of the runtime this module consults. Status only, never a credential value. */
type ProbeRuntime = Pick<ModelRuntime, 'getProviders' | 'getModels' | 'getProviderAuthStatus'>;

/** The sign-in methods Pi offers for a provider, with Pi's own labels. A method without a sign-in can only be set up outside the app. */
function signInMethods(provider: Provider): ProviderCatalogEntry['signIn'] {
  const { apiKey, oauth } = provider.auth;
  return [
    ...(oauth ? [{ method: 'oauth' as const, label: oauth.loginLabel ?? oauth.name }] : []),
    ...(apiKey?.login ? [{ method: 'api_key' as const, label: apiKey.name }] : []),
  ];
}

/** The environment variable a credential came from, when that is where it came from. */
function environmentLabel(runtime: ProbeRuntime, id: string): string | undefined {
  try { return runtime.getProviderAuthStatus(id).label; }
  catch { return undefined; }
}

/** Read one provider's status. Undefined for a provider that lists no models: there is nothing to choose for it. */
function entryFor(runtime: ProbeRuntime, provider: Provider, mode: AgentAuthSelection['mode'], current: ModelChoice | null, starting: ModelChoice | null): ProviderCatalogEntry | undefined {
  const { id } = provider;
  const credentialSource = resolveAuthSource(runtime, id, mode);
  const credentialAvailable = credentialSource !== 'unavailable';
  const label = credentialSource === 'environment' ? environmentLabel(runtime, id) : undefined;
  let models: { id: string; label: string }[];
  let suggestedModel: string | null = null;
  try {
    models = runtime.getModels(id).map((model) => ({ id: model.id, label: model.name ?? model.id }));
    if (models.length === 0) return undefined;
    if (credentialAvailable) suggestedModel = suggestModel(runtime, id, current, starting);
  } catch { models = []; }
  return { id, label: provider.name, credentialAvailable, credentialSource, ...(label ? { credentialLabel: label } : {}), signIn: signInMethods(provider), models, suggestedModel };
}

/**
 * Report every provider that offers a model.
 *
 * @param runtime The open runtime.
 * @param mode The configured credential selection, which labels a stored credential.
 * @param current The saved provider and model, kept as the suggestion where it still fits.
 * @param starting The model Pi itself starts with, if known.
 * @returns Providers with a credential first, each group in alphabetical order. Empty when the list cannot be read.
 * @example describeProviders(runtime, 'managed', null, null).filter((entry) => entry.credentialAvailable)
 */
export function describeProviders(runtime: ProbeRuntime, mode: AgentAuthSelection['mode'], current: ModelChoice | null, starting: ModelChoice | null): ProviderCatalogEntry[] {
  let providers: readonly Provider[];
  try { providers = runtime.getProviders(); }
  catch { return []; }
  return providers
    .flatMap((provider) => entryFor(runtime, provider, mode, current, starting) ?? [])
    .sort((a, b) => Number(b.credentialAvailable) - Number(a.credentialAvailable) || a.label.localeCompare(b.label, 'en'));
}
