import { HISTORY_SEARCH_MAX_CHARS, isCalendarDate, isResultTypeGroup, type ResultTypeGroup } from '@automate/core';

/** The Results page's address, which is the only source of its filters. */
export interface ResultsSearch {
  readonly q?: string;
  readonly type?: ResultTypeGroup;
  readonly favorites?: true;
  readonly from?: string;
  readonly to?: string;
}

const realDate = (value: unknown): value is string => typeof value === 'string' && isCalendarDate(value);

/** Read the page's address, leaving out anything that is not a filter. A number is a search too: the router reads `?q=2026` as one. */
export function parseResultsSearch(value: Record<string, unknown>): ResultsSearch {
  const q = typeof value.q === 'string' || typeof value.q === 'number' ? String(value.q).trim().slice(0, HISTORY_SEARCH_MAX_CHARS) : '';
  return {
    ...(q ? { q } : {}), ...(isResultTypeGroup(value.type) ? { type: value.type } : {}), ...(value.favorites === true ? { favorites: true } : {}),
    ...(realDate(value.from) ? { from: value.from } : {}), ...(realDate(value.to) ? { to: value.to } : {}),
  };
}

/** How many filters are on. The search is not one of them: it is always in view. */
export const countFilters = ({ type, favorites, from, to }: ResultsSearch): number => [type, favorites, from, to].filter((value) => value !== undefined).length;
