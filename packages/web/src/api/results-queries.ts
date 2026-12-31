import { Value } from '@sinclair/typebox/value';
import { useInfiniteQuery, useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { FavoriteResponseSchema, HISTORY_PAGE_DEFAULT, ResultsPageSchema, type ArtifactListResponse, type ArtifactView, type FavoriteResponse, type ResultTypeGroup, type ResultsPage } from '@automate/core';
import { getJson, sendJson } from './api-client';

/** What the results list is narrowed to. `from` is included and `before` is not, in seconds since 1970. */
export interface ResultFilters {
  readonly q?: string;
  readonly type?: ResultTypeGroup;
  readonly favorites?: true;
  readonly from?: number;
  readonly before?: number;
}

/** Fetch one page of every task's outputs, newest first. */
export function getResults(filters: ResultFilters, cursor?: string): Promise<ResultsPage> {
  const search = new URLSearchParams({ limit: String(HISTORY_PAGE_DEFAULT) });
  for (const [key, value] of Object.entries({ ...filters, cursor })) if (value !== undefined) search.set(key, String(value));
  return getJson(`/artifacts?${search}`, (value): value is ResultsPage => Value.Check(ResultsPageSchema, value));
}

/**
 * Every task's outputs, page by page. Outputs appear only when a run ends, so nothing polls.
 * @param filters What to list, or null while the filters make no sense: then nothing is asked for.
 */
export function useResults(filters: ResultFilters | null) {
  return useInfiniteQuery({
    queryKey: ['results', filters], initialPageParam: undefined as string | undefined, enabled: filters !== null,
    queryFn: ({ pageParam }) => getResults(filters ?? {}, pageParam),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchOnWindowFocus: true,
  });
}

/** Mark one output, or take the mark away, and show the saved state wherever that output is on screen. */
export function useSetFavorite({ id, taskId, executionId }: Pick<ArtifactView, 'id' | 'taskId' | 'executionId'>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (favorite: boolean): Promise<FavoriteResponse> => sendJson(`/artifacts/${id}/favorite`, 'PUT', { favorite }, (value): value is FavoriteResponse => Value.Check(FavoriteResponseSchema, value)),
    onSuccess: ({ favorite }) => {
      const mark = (artifact: ArtifactView): ArtifactView => (artifact.id === id ? { ...artifact, favorite } : artifact);
      client.setQueriesData<InfiniteData<ResultsPage>>({ queryKey: ['results'] }, (data) => data && { ...data, pages: data.pages.map((page) => ({ ...page, items: page.items.map((item) => ({ ...item, artifact: mark(item.artifact) })) })) });
      client.setQueriesData<ArtifactListResponse>({ queryKey: ['artifacts', executionId] }, (data) => data && { ...data, artifacts: data.artifacts.map(mark) });
      // Stale, but not read again now: an output unmarked in the Favorites list stays there until the list is next loaded.
      void client.invalidateQueries({ queryKey: ['results'], refetchType: 'none' });
      // The delete dialog names the task's favorites.
      void client.invalidateQueries({ queryKey: ['task', String(taskId)] });
    },
  });
}
