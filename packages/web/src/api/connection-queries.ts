// The connection to an AI service (FEAT-116).
//
// Everything here that can carry a secret is a plain async call and never a
// `useMutation`: TanStack Query keeps a mutation's variables in memory.

import { useQuery, type QueryClient, type UseQueryResult } from '@tanstack/react-query';
import { Value } from '@sinclair/typebox/value';
import {
  ConnectionCheckResponseSchema, CurrentSignInResponseSchema, PersonalSignInResponseSchema, ProviderReadinessSchema, RemoveCredentialResponseSchema, UseSignInResponseSchema,
  type AutoMateError, type ConnectionCheckResponse, type CurrentSignInResponse, type PersonalSignInResponse, type ProviderReadiness, type RemoveCredentialResponse,
  type SignInState, type StartSignInRequest, type UseSignInRequest, type UseSignInResponse,
} from '@automate/core';
import { getJson, sendJson } from './api-client';

/** Every cached answer that depends on the connection. */
const DEPENDENT_KEYS = [['agent'], ['setup']] as const;

/** Reread everything that depends on the connection. @param client The query client. @example await refreshConnection(client) */
export async function refreshConnection(client: QueryClient): Promise<void> {
  await Promise.all(DEPENDENT_KEYS.map((queryKey) => client.invalidateQueries({ queryKey })));
}

/** Whether a request for the AI can start. A failed read is not retried: the server decides in the end. @returns A cached query over `GET /api/agent/readiness`. @example useReadiness().data?.status */
export function useReadiness(): UseQueryResult<ProviderReadiness, AutoMateError> {
  return useQuery<ProviderReadiness, AutoMateError>({
    queryKey: ['agent', 'readiness'],
    queryFn: () => getJson('/agent/readiness', (value): value is ProviderReadiness => Value.Check(ProviderReadinessSchema, value)),
    retry: false,
  });
}

/** Whether the person already signed in with Pi on this computer. @returns A cached query over `GET /api/agent/personal-sign-in`. @example usePersonalSignIn().data?.found */
export function usePersonalSignIn(): UseQueryResult<PersonalSignInResponse, AutoMateError> {
  return useQuery<PersonalSignInResponse, AutoMateError>({
    queryKey: ['agent', 'personal-sign-in'],
    queryFn: () => getJson('/agent/personal-sign-in', (value): value is PersonalSignInResponse => Value.Check(PersonalSignInResponseSchema, value)),
    retry: false,
  });
}

const isSignIn = (value: unknown): value is CurrentSignInResponse => Value.Check(CurrentSignInResponseSchema, value);

/** Send one change to the sign-in in progress. */
async function changeSignIn(path: string, method: 'POST' | 'DELETE', body?: unknown): Promise<SignInState | null> {
  return (await sendJson(`/agent/sign-ins${path}`, method, body, isSignIn)).signIn;
}

/** Read the sign-in in progress. @returns Null when there is none, for example after a restart. @example await getCurrentSignIn() */
export async function getCurrentSignIn(): Promise<SignInState | null> { return (await getJson('/agent/sign-ins/current', isSignIn)).signIn; }
/** Start a sign-in, ending any other one. @param request The provider, the method, and an optional model. @returns Its first state. @example await startSignIn({ provider, method: 'oauth' }) */
export function startSignIn(request: StartSignInRequest): Promise<SignInState | null> { return changeSignIn('', 'POST', request); }
/** Answer Pi's question. The value travels in the body only. @param id The sign-in. @param questionId The question on screen. @param value The answer. @returns The state after it. @example await answerSignIn(id, questionId, value) */
export function answerSignIn(id: string, questionId: string, value: string): Promise<SignInState | null> { return changeSignIn(`/${id}/answers`, 'POST', { questionId, value }); }
/** Save a key the AI service refused. @param id The sign-in. @returns The state after it. @example await saveSignInAnyway(id) */
export function saveSignInAnyway(id: string): Promise<SignInState | null> { return changeSignIn(`/${id}/save-anyway`, 'POST'); }
/** Stop a sign-in. @param id The sign-in. @returns Its final state. @example await cancelSignIn(id) */
export function cancelSignIn(id: string): Promise<SignInState | null> { return changeSignIn(`/${id}`, 'DELETE'); }

/** Remove the separate sign-in of one provider. @param provider Provider key. @returns What still supplies a sign-in. @example await removeCredential(provider) */
export function removeCredential(provider: string): Promise<RemoveCredentialResponse> {
  return sendJson(`/agent/credentials/${encodeURIComponent(provider)}`, 'DELETE', undefined, (value): value is RemoveCredentialResponse => Value.Check(RemoveCredentialResponseSchema, value));
}

/** The two sign-ins a person can switch between. */
export type SignInSide = 'personal' | 'separate';

/** Choose which sign-in Auto-Mate uses. Neither is removed. @param side What Pi already has, or Auto-Mate's own. @param request An optional provider and model. @returns The outcome, or what is left to choose. @example await switchSignIn('personal', {}) */
export function switchSignIn(side: SignInSide, request: UseSignInRequest): Promise<UseSignInResponse> {
  return sendJson(`/agent/use-${side}-sign-in`, 'POST', request, (value): value is UseSignInResponse => Value.Check(UseSignInResponseSchema, value));
}

/** Check the sign-in in use with one very short message. @returns The status in plain words. @example (await checkConnection()).status */
export function checkConnection(): Promise<ConnectionCheckResponse> {
  return sendJson('/agent/check', 'POST', {}, (value): value is ConnectionCheckResponse => Value.Check(ConnectionCheckResponseSchema, value));
}
