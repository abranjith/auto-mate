import { Router } from 'express';
import { Value } from '@sinclair/typebox/value';
import { SignInAnswerRequestSchema, StartSignInRequestSchema, ValidationError, type SignInAnswerRequest, type StartSignInRequest } from '@automate/core';
import type { SignInService } from '../agent/index';
import { handle, noStore } from './agent-route';

/** Dependencies for {@link signInRoute}. */
export interface SignInRouteDependencies { readonly signIns: SignInService }

/**
 * Build the endpoints that sign in to an AI service (FEAT-116 TASK-003).
 *
 * Secrets only travel in: they arrive in a request body and no response
 * contains one. A rejected body is never described, so a message cannot repeat it.
 *
 * @param deps The sign-in service.
 * @returns A router mounted by `createApp`, behind the origin guard.
 * @example app.use(signInRoute({ signIns }))
 */
export function signInRoute({ signIns }: SignInRouteDependencies): Router {
  const router = Router();
  router.use(['/api/agent/sign-ins', '/api/agent/credentials'], noStore);
  router.post('/api/agent/sign-ins', handle(async (request, response) => {
    if (!Value.Check(StartSignInRequestSchema, request.body)) throw new ValidationError('Choose an AI service and a way to sign in.');
    response.status(201).json({ signIn: await signIns.start(request.body as StartSignInRequest) });
  }));
  router.get('/api/agent/sign-ins/current', handle(async (_request, response) => { response.json({ signIn: signIns.current() }); }));
  router.post('/api/agent/sign-ins/:id/answers', handle(async (request, response) => {
    if (!Value.Check(SignInAnswerRequestSchema, request.body)) throw new ValidationError('The answer could not be read. Enter it again.');
    const { questionId, value } = request.body as SignInAnswerRequest;
    response.json({ signIn: await signIns.answer(String(request.params.id), questionId, value) });
  }));
  router.post('/api/agent/sign-ins/:id/save-anyway', handle(async (request, response) => { response.json({ signIn: await signIns.saveAnyway(String(request.params.id)) }); }));
  router.delete('/api/agent/sign-ins/:id', handle(async (request, response) => { response.json({ signIn: await signIns.cancel(String(request.params.id)) }); }));
  router.delete('/api/agent/credentials/:provider', handle(async (request, response) => { response.json(await signIns.remove(String(request.params.provider))); }));
  return router;
}
