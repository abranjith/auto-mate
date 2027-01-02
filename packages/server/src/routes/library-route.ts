import { normalizeLibraryName, ValidationError, type AllowedLibrariesResponse } from '@automate/core';
import { Router } from 'express';
import type { ServerConfig } from '../config/env';
import type { AllowedLibraryRepository } from '../db/repositories/allowed-library-repository';
import { originGuard } from '../middleware/origin-guard';

export interface LibraryRouteDependencies {
  readonly allowed: Pick<AllowedLibraryRepository, 'list' | 'remove'>;
  readonly config: ServerConfig;
}

/** List the libraries a person allowed, and forget one so that the app asks again. */
export function libraryRoute({ allowed, config }: LibraryRouteDependencies): Router {
  const router = Router();
  const list = (): AllowedLibrariesResponse => ({ libraries: allowed.list().map(({ name, origin, allowedAt }) => ({ name, origin, allowedAt: allowedAt.toISOString() })) });
  router.get('/api/libraries', (_request, response, next) => { try { response.json(list()); } catch (cause) { next(cause); } });
  router.delete('/api/libraries/:name', originGuard(config), (request, response, next) => {
    try {
      const name = normalizeLibraryName(String(request.params.name));
      if (!name) throw new ValidationError('That is not a library name.');
      // Removing one that is already gone is what the person wanted.
      allowed.remove(name);
      response.json(list());
    } catch (cause) { next(cause); }
  });
  return router;
}
