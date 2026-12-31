import type { AgentConfigResponse, ProviderCatalogResponse } from '@automate/core';

/** The selection in the words Pi uses. */
export interface SelectionNames { readonly service: string; readonly model: string }

/**
 * Name the AI service and model in use as Pi names them.
 *
 * @param config The saved selection.
 * @param catalog What Pi reports.
 * @returns The names, or null while either is unknown. Never an id in place of a service's name.
 * @example selectionNames(config, catalog)?.service
 */
export function selectionNames(config: AgentConfigResponse | undefined, catalog: ProviderCatalogResponse | undefined): SelectionNames | null {
  if (!config) return null;
  const entry = catalog?.providers.find(({ id }) => id === config.provider);
  if (!entry) return null;
  return { service: entry.label, model: entry.models.find(({ id }) => id === config.model)?.label ?? config.model };
}
