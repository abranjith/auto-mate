import { Value } from '@sinclair/typebox/value';
import { useQuery } from '@tanstack/react-query';
import { HISTORY_LIVE_REFRESH_MS, HomeSummarySchema, type HomeSummary } from '@automate/core';
import { getJson } from './api-client';

/** Read everything the home page shows. */
export function getHomeSummary(): Promise<HomeSummary> {
  return getJson('/home', (value): value is HomeSummary => Value.Check(HomeSummarySchema, value));
}

/**
 * Poll while a task runs, because it may start to wait for the person. Nothing else on the page changes by itself.
 * @param summary The last answer, if there is one.
 * @returns The refetch interval, or `false` to stop polling.
 */
export function homeRefreshInterval(summary: HomeSummary | undefined): number | false {
  return summary && summary.runningCount > 0 ? HISTORY_LIVE_REFRESH_MS : false;
}

/** The home page's summary; opening the page, focus, and reconnect refetch it. */
export function useHomeSummary() {
  return useQuery({ queryKey: ['home'], queryFn: getHomeSummary, refetchInterval: (query) => homeRefreshInterval(query.state.data), refetchOnMount: 'always', refetchOnWindowFocus: true, refetchOnReconnect: true });
}
