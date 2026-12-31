import { randomUUID } from 'node:crypto';
import type { AppMetaRepository } from '../db/repositories/app-meta-repository';

const INSTALLATION_ID_KEY = 'agent.installation_id';

/**
 * Read this installation's random id, creating it on first use.
 *
 * Only an account sign-in that asks for a stable id receives it.
 *
 * @param meta The application metadata store.
 * @returns The same id on every call.
 * @example getInstallationId(new AppMetaRepository(connection))
 */
export function getInstallationId(meta: Pick<AppMetaRepository, 'get' | 'set'>): string {
  const existing = meta.get(INSTALLATION_ID_KEY);
  if (existing) return existing;
  const created = randomUUID();
  meta.set(INSTALLATION_ID_KEY, created);
  return created;
}
