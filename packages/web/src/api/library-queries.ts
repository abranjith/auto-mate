import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Value } from '@sinclair/typebox/value';
import { AllowedLibrariesResponseSchema, type AllowedLibrariesResponse } from '@automate/core';
import { getJson, sendJson } from './api-client';

const KEY = ['libraries'] as const;
const isList = (value: unknown): value is AllowedLibrariesResponse => Value.Check(AllowedLibrariesResponseSchema, value);

/** The libraries the person agreed to add. */
export function useAllowedLibraries() {
  return useQuery({ queryKey: KEY, queryFn: () => getJson('/libraries', isList) });
}

/** Forget one agreement, so that the app asks again. */
export function useRemoveAllowedLibrary() {
  const client = useQueryClient();
  return useMutation({ mutationFn: (name: string) => sendJson(`/libraries/${encodeURIComponent(name)}`, 'DELETE', undefined, isList), onSuccess: (list) => client.setQueryData(KEY, list) });
}
