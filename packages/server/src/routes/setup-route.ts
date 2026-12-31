import { Router } from 'express';
import { Value } from '@sinclair/typebox/value';
import { SetupEventRequestSchema, ValidationError, type SetupEventRequest } from '@automate/core';
import type { SetupService } from '../setup/setup-service';
import { handle, noStore } from './agent-route';

/** Dependencies for {@link setupRoute}. */
export interface SetupRouteDependencies { readonly setup: SetupService }

/**
 * Build the endpoints of the guided first run (FEAT-116 TASK-006).
 *
 * @param deps The setup service.
 * @returns A router mounted by `createApp`, behind the origin guard.
 * @example app.use(setupRoute({ setup }))
 */
export function setupRoute({ setup }: SetupRouteDependencies): Router {
  const router = Router();
  router.use('/api/setup', noStore);
  router.get('/api/setup', handle(async (_request, response) => { response.json(await setup.state()); }));
  router.post('/api/setup/events', handle(async (request, response) => {
    if (!Value.Check(SetupEventRequestSchema, request.body)) throw new ValidationError('That setup step is not known.');
    response.json(await setup.record((request.body as SetupEventRequest).event));
  }));
  return router;
}
