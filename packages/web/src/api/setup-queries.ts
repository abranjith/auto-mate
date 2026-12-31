import { useQuery, useQueryClient, type QueryClient, type UseQueryResult } from '@tanstack/react-query';
import { Value } from '@sinclair/typebox/value';
import { SetupStateSchema, type AutoMateError, type SetupEvent, type SetupState } from '@automate/core';
import { getJson, sendJson } from './api-client';

const KEY = ['setup'] as const;
const isState = (value: unknown): value is SetupState => Value.Check(SetupStateSchema, value);

/** Read where the person stands in setup. A failure is not retried, so the start page never waits for it. @returns A query over `GET /api/setup`. @example useSetupState().data?.currentStep */
export function useSetupState(): UseQueryResult<SetupState, AutoMateError> {
  return useQuery<SetupState, AutoMateError>({ queryKey: KEY, queryFn: () => getJson('/setup', isState), retry: false });
}

/** Record what the person did. Every event is safe to repeat. @param client The query client, whose cached state is replaced. @param event The event. @returns The state after it. @example await recordSetupEvent(client, 'disclosure_seen') */
export async function recordSetupEvent(client: QueryClient, event: SetupEvent): Promise<SetupState> {
  const state = await sendJson('/setup/events', 'POST', { event }, isState);
  client.setQueryData(KEY, state);
  return state;
}

/** Bind {@link recordSetupEvent} to this page's query client. @returns The function. @example await useSetupEvent()('dismissed') */
export function useSetupEvent(): (event: SetupEvent) => Promise<SetupState> {
  const client = useQueryClient();
  return (event) => recordSetupEvent(client, event);
}
