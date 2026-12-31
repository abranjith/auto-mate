import { useCallback, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { AutoMateError, resultDateBounds, type ResultItem } from '@automate/core';
import { useResults, type ResultFilters } from '../../api/results-queries';
import { ds } from '../../design-system/tokens';
import { ResultCard } from './result-card';
import { ResultsFilters, type OnResultsChange } from './results-filters';
import { countFilters, parseResultsSearch, type ResultsSearch } from './results-search';

/** Turn the address into what to ask the server, or say what is wrong with the dates. */
function filtersOf({ from, to, ...rest }: ResultsSearch, timeZone: string): { filters: ResultFilters | null; problem: string | null } {
  try { return { filters: { ...rest, ...resultDateBounds({ from, to, timeZone }) }, problem: null }; }
  catch (cause) {
    if (cause instanceof AutoMateError) return { filters: null, problem: cause.message };
    throw cause;
  }
}

function LoadProblem({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const reference = error instanceof AutoMateError ? error.correlationId : undefined;
  return <div role="alert" className={ds.noteDanger}>
    <p>Results could not be loaded.{reference ? ` Reference: ${reference}.` : ''}</p>
    <button type="button" className={ds.btnPlainSmall} onClick={onRetry}>Try again</button>
  </div>;
}

/** Say why the list is empty, and what to do about it. */
function NoResults({ search, onClear }: { search: ResultsSearch; onClear: () => void }) {
  const filters = countFilters(search);
  if (filters === 0 && !search.q) return <p>Nothing here yet. Files your tasks make will show up here. <Link to="/new" className={ds.linkButton}>New task</Link></p>;
  const onlyFavorites = search.favorites && filters === 1 && !search.q;
  return <p>{onlyFavorites ? 'No favorites yet. Select the star on any result to keep it easy to find.' : 'No results match.'} <button type="button" className={ds.linkButton} onClick={onClear}>Clear filters</button></p>;
}

/** The outputs, and a way to more of them that moves focus to the first new one. */
function ResultList({ items, list }: { items: readonly ResultItem[]; list: ReturnType<typeof useResults> }) {
  const more = async () => {
    const next = items.length;
    await list.fetchNextPage();
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-result-index="${next}"] :is(button, a)`)?.focus());
  };
  return <>
    <ul className={ds.resultList}>{items.map((item, index) => <ResultCard key={item.artifact.id} item={item} index={index} />)}</ul>
    {list.error ? <LoadProblem error={list.error} onRetry={() => void (list.isFetchNextPageError ? more() : list.refetch())} /> : null}
    {list.hasNextPage && !list.isFetchNextPageError ? <div><button type="button" className={ds.btnPlain} disabled={list.isFetchingNextPage} onClick={() => void more()}>Load more</button></div> : null}
  </>;
}

/** Every file Auto-Mate has made, from every task, newest first. */
export function ResultsPage({ search, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone }: { search: ResultsSearch; timeZone?: string }) {
  const navigate = useNavigate();
  const [cleared, setCleared] = useState(0);
  const { filters, problem } = filtersOf(search, timeZone);
  const list = useResults(filters);
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const change = useCallback<OnResultsChange>((patch) => void navigate({ to: '/results', search: (old: Record<string, unknown>) => parseResultsSearch({ ...old, ...patch }), replace: true }), [navigate]);
  // A new key also drops a search that was typed but not passed on yet.
  const clear = () => { setCleared(cleared + 1); void navigate({ to: '/results', search: {}, replace: true }); };
  return <div className={ds.homePage}>
    <h1 className={ds.pageTitle}>Results</h1>
    <ResultsFilters key={cleared} search={search} onChange={change} dateProblem={problem} />
    {problem ? null : items.length > 0 ? <ResultList items={items} list={list} />
      : list.error ? <LoadProblem error={list.error} onRetry={() => void list.refetch()} />
        : list.isPending ? <p role="status" className={ds.smallMuted}>Loading…</p>
          : <NoResults search={search} onClear={clear} />}
  </div>;
}
