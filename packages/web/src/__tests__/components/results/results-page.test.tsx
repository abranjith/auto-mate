import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from '@tanstack/react-router';
import type { ArtifactView, ResultItem } from '@automate/core';
import { ResultsPage } from '../../../components/results/results-page';
import { parseResultsSearch } from '../../../components/results/results-search';
import { HOSTILE, artifact } from '../artifacts/artifact-fixtures';
import { Failure, fakeApi, renderWithClient, type Handler } from '../../support/fake-api';

beforeEach(() => vi.stubGlobal('scrollTo', vi.fn()));
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const item = (view: Partial<ArtifactView> = {}, rest: { name?: string; run?: Partial<ResultItem['run']> } = {}): ResultItem => ({ artifact: artifact(view), task: { id: 3, name: rest.name ?? 'Monthly report' }, run: { id: 2, runNumber: 2, status: 'completed', errorCode: null, ...rest.run } });
const page = (...items: ResultItem[]) => ({ items, nextCursor: null, hasMore: false });

/** The page at an address, in a time zone, over a scripted server. */
function mount(address: string, results: Handler, handlers: Record<string, Handler> = {}) {
  const api = fakeApi({ 'GET /artifacts': results, ...handlers });
  const root = createRootRoute({ component: Outlet });
  const route = createRoute({ getParentRoute: () => root, path: '/results', validateSearch: parseResultsSearch, component: function Page() { return <ResultsPage search={route.useSearch()} timeZone="America/New_York" />; } });
  const elsewhere = createRoute({ getParentRoute: () => root, path: '/new', component: () => <p>New task page</p> });
  const router = createRouter({ routeTree: root.addChildren([route, elsewhere]), history: createMemoryHistory({ initialEntries: [address] }) });
  const view = renderWithClient(<RouterProvider router={router as never} />, { strict: true });
  /** What each request for results asked for, without the page size. */
  const asked = () => api.calls.filter(({ path }) => path.startsWith('/artifacts?')).map(({ path }) => { const query = new URLSearchParams(path.split('?')[1]); query.delete('limit'); return Object.fromEntries(query); });
  return { ...view, api, router, asked, address: () => router.state.location.search as Record<string, unknown> };
}
const openFilters = async () => userEvent.click(await screen.findByRole('button', { name: /^Filters/ }));
const pressed = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-pressed');

describe('the list', () => {
  it('shows what each file is and links to its run by the number people know', async () => {
    mount('/results', () => page(item()));
    const card = await screen.findByRole('listitem');
    expect(card.textContent).toMatch(/Totals.*Table \(CSV\) · 2 KB · /);
    expect(card.textContent).not.toContain('Done');
    expect(within(card).getByRole('link', { name: 'From Monthly report · Run 2' }).getAttribute('href')).toBe('/tasks/3/runs/2');
    expect(within(card).getByRole('link', { name: 'Download: totals.csv' }).getAttribute('href')).toBe('/api/artifacts/1/download');
    expect(within(card).getByRole('button', { name: 'Favorite: Totals' })).toBeTruthy();
  });

  it('opens a file under its title, with its filename, and closes it again', async () => {
    mount('/results', () => page(item()), { 'GET /artifacts/1/rows': () => ({ columns: ['region'], rows: [['North']], offset: 0, limit: 100, hasMore: false, scannedRowsCapped: false, truncatedCellCount: 0, sheet: null, otherSheets: [], formulaCellCount: null }) });
    const title = await screen.findByRole('button', { name: 'Totals' });
    expect([title.getAttribute('aria-expanded'), screen.queryByText('totals.csv')]).toEqual(['false', null]);
    await userEvent.click(title);
    expect(await screen.findByText('North')).toBeTruthy();
    expect([title.getAttribute('aria-expanded'), !!screen.getByText('totals.csv')]).toEqual(['true', true]);
    await userEvent.click(title);
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('never loads a generated page before Show preview', async () => {
    const { container } = mount('/results', () => page(item({ type: 'html', renderMode: 'sandboxed_html', title: 'Report', filename: 'r.html', extension: '.html' })));
    await userEvent.click(await screen.findByRole('button', { name: 'Report' }));
    const show = await screen.findByRole('button', { name: /Show preview/ });
    expect(container.querySelector('iframe')).toBeNull();
    await userEvent.click(show);
    expect(container.querySelector('iframe')).toBeTruthy();
  });

  it('says when a file was not listed, and what became of a run that was not accepted', async () => {
    mount('/results', () => page(item({ id: 1, title: null, declared: false }), item({ id: 2, title: 'Wrong' }, { run: { status: 'rejected' } }), item({ id: 3, title: 'Cut' }, { run: { status: 'failed', errorCode: 'EXECUTION_INTERRUPTED' } })));
    const cards = await screen.findAllByRole('listitem');
    expect(within(cards[0]!).getByRole('button', { name: 'totals.csv' })).toBeTruthy();
    expect(cards.map((card) => /Not listed|You said this wasn't right|Interrupted/.exec(card.textContent!)?.[0])).toEqual(['Not listed', "You said this wasn't right", 'Interrupted']);
  });

  it('offers only a download for a file it cannot show', async () => {
    mount('/results', () => page(item({ renderMode: 'download_only' })));
    expect(await screen.findByText('Totals')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Totals' })).toBeNull();
  });

  it('shows every hostile name as plain text', async () => {
    const { container } = mount('/results', () => page(...HOSTILE.map((text, index) => item({ id: index + 1, title: index % 2 ? text : null, filename: text, description: text }, { name: text }))));
    for (const card of await screen.findAllByRole('listitem')) { const text = HOSTILE[Number(card.dataset.resultIndex)]!; expect(within(card).getAllByText(text, { exact: false }).length).toBeGreaterThan(1); }
    expect(container.querySelector('script, img, iframe, a[href^="javascript:"]')).toBeNull();
  });

  it('adds the next page and moves focus to its first file, also after a failed try', async () => {
    let fail = true;
    const { asked } = mount('/results', (_body, path) => {
      if (!path.includes('cursor=5')) return { items: [item({ id: 5, title: 'First' })], nextCursor: '5', hasMore: true };
      return fail ? new Failure(500, 'REPOSITORY_ERROR', 'no') : page(item({ id: 4, title: 'Second' }));
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not be loaded/);
    expect(screen.getByRole('button', { name: 'First' })).toBeTruthy();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Second' })));
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    expect(asked().at(-1)).toEqual({ cursor: '5' });
  });

  it('leads to a new task when there is nothing yet', async () => {
    mount('/results', () => page());
    expect((await screen.findByText(/Nothing here yet\. Files your tasks make will show up here\./)).textContent).toContain('New task');
    expect(screen.getByRole('link', { name: 'New task' }).getAttribute('href')).toBe('/new');
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });

  it('explains a failed load and tries again', async () => {
    let fail = true;
    mount('/results', () => (fail ? new Failure(500, 'REPOSITORY_ERROR', 'no') : page(item())));
    expect((await screen.findByRole('alert')).textContent).toContain('Results could not be loaded.');
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Totals' })).toBeTruthy();
  });

  it('keeps a file in view after its star is taken away in the Favorites list', async () => {
    const { asked } = mount('/results?favorites=true', () => page(item({ favorite: true })), { 'PUT /artifacts/1/favorite': () => ({ id: 1, favorite: false }) });
    const star = await screen.findByRole('button', { name: 'Favorite: Totals' });
    const before = asked().length;
    await userEvent.click(star);
    await waitFor(() => expect(star.getAttribute('aria-pressed')).toBe('false'));
    expect(screen.getByRole('listitem').contains(star)).toBe(true);
    expect(asked()).toHaveLength(before);
  });
});

describe('search and filters', () => {
  it('asks once after typing stops, for the trimmed words', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { asked, address } = mount('/results', () => page(item()));
    await user.type(await screen.findByRole('searchbox', { name: 'Search your results' }), ' sales ');
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    await waitFor(() => expect(address()).toEqual({ q: 'sales' }));
    await waitFor(() => expect(new Set(asked().map(({ q }) => q))).toEqual(new Set([undefined, 'sales'])));
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe(' sales ');
  });

  it('does not come back to the page when the person leaves it before the search starts', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { router } = mount('/results', () => page());
    await user.type(await screen.findByRole('searchbox'), 'x');
    await user.click(await screen.findByRole('link', { name: 'New task' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(router.state.location.pathname).toBe('/new');
  });

  it('keeps kind, favorites, and search together in the address, and counts what is on', async () => {
    const { address, asked } = mount('/results?q=sales', () => page(item()));
    await openFilters();
    expect([pressed('All'), pressed('Pictures'), pressed('Favorites')]).toEqual(['true', 'false', 'false']);
    await userEvent.click(screen.getByRole('button', { name: 'Pictures' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Favorites' }));
    await waitFor(() => expect(address()).toEqual({ q: 'sales', type: 'pictures', favorites: true }));
    expect([pressed('All'), pressed('Pictures'), pressed('Favorites')]).toEqual(['false', 'true', 'true']);
    await waitFor(() => expect(asked().at(-1)).toEqual({ q: 'sales', type: 'pictures', favorites: 'true' }));
    expect(screen.getByRole('button', { name: 'Filters (2 on)' }).getAttribute('aria-expanded')).toBe('true');
    await userEvent.click(screen.getByRole('button', { name: 'All' }));
    await userEvent.click(screen.getByRole('button', { name: 'Favorites' }));
    await waitFor(() => expect(address()).toEqual({ q: 'sales' }));
    expect(screen.getByRole('button', { name: 'Filters' })).toBeTruthy();
  });

  it('turns the chosen days into instants in the person\'s own time zone', async () => {
    const { asked, address } = mount('/results', () => page(item()));
    await openFilters();
    fireEvent.change(screen.getByLabelText('Made from'), { target: { value: '2026-12-01' } });
    fireEvent.change(screen.getByLabelText('Made to'), { target: { value: '2026-12-02' } });
    await waitFor(() => expect(asked().at(-1)).toEqual({ from: String(Date.UTC(2026, 11, 1, 5) / 1000), before: String(Date.UTC(2026, 11, 3, 5) / 1000) }));
    fireEvent.change(screen.getByLabelText('Made from'), { target: { value: '' } });
    await waitFor(() => expect(address()).toEqual({ to: '2026-12-02' }));
  });

  it('restores every control from the address, and shows the count while they are closed', async () => {
    mount('/results?q=2026&type=text&favorites=true&from=2026-12-01&to=2026-12-05', () => page(item()));
    expect(((await screen.findByRole('searchbox')) as HTMLInputElement).value).toBe('2026');
    expect(screen.getByRole('button', { name: 'Filters (4 on)' }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByLabelText('Made from')).toBeNull();
    await openFilters();
    expect([pressed('Text and data'), pressed('Favorites')]).toEqual(['true', 'true']);
    expect(['Made from', 'Made to'].map((label) => (screen.getByLabelText(label) as HTMLInputElement).value)).toEqual(['2026-12-01', '2026-12-05']);
  });

  it('ignores what is not a filter', async () => {
    const { asked } = mount('/results?q=%20%20&type=csv&favorites=1&from=2026-02-30&to=soon&page=4', () => page(item()));
    expect(await screen.findByRole('button', { name: 'Filters' })).toBeTruthy();
    await waitFor(() => expect(asked().length).toBeGreaterThan(0));
    for (const query of asked()) expect(query).toEqual({});
  });

  it('explains a last day before the first, joined to both dates, and asks for nothing', async () => {
    const { asked } = mount('/results?from=2026-12-05&to=2026-12-01', () => page(item()));
    expect((await screen.findByRole('alert')).textContent).toBe('Choose an end date on or after the start date.');
    await openFilters();
    for (const label of ['Made from', 'Made to']) expect(document.getElementById(screen.getByLabelText(label).getAttribute('aria-describedby')!)?.textContent).toMatch(/^Choose an end date/);
    expect(asked()).toEqual([]);
  });

  it('clears everything when nothing matches, also a search that was only just typed', async () => {
    const { address } = mount('/results?q=zebra&type=tables', (_body, path) => (path.includes('q=') || path.includes('type=') ? page() : page(item())));
    expect(await screen.findByText(/No results match\./)).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zebras' } });
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByRole('button', { name: 'Totals' })).toBeTruthy();
    expect(address()).toEqual({});
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
  });

  it('explains the star when there are no favorites, and only then', async () => {
    mount('/results?favorites=true', () => page());
    expect(await screen.findByText(/No favorites yet\. Select the star on any result to keep it easy to find\./)).toBeTruthy();
    cleanup();
    mount('/results?favorites=true&type=tables', () => page());
    expect(await screen.findByText(/No results match\./)).toBeTruthy();
  });
});
