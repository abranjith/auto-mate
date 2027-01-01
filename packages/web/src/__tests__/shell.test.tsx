import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { Route as RootRoute } from '../routes/__root';
import { Failure } from './support/fake-api';
import { connectedState, renderApp } from './support/render-app';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); delete document.documentElement.dataset.theme; });

/** Answer the one question the shell asks about the width. */
function screenWidth(wide: boolean) {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: wide, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
}
const navigation = async () => within(await screen.findByRole('navigation', { name: 'Main navigation' }));
const places = (nav: Awaited<ReturnType<typeof navigation>>) => nav.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')]);
const current = (nav: Awaited<ReturnType<typeof navigation>>) => nav.getAllByRole('link').filter((link) => link.getAttribute('aria-current') === 'page').map((link) => link.textContent);

it('opens on Home, without the task box, and lists the seven places in the top bar', async () => {
  screenWidth(true);
  renderApp('/', connectedState());
  expect(await screen.findByRole('heading', { level: 1, name: 'Home' })).toBeTruthy();
  expect(screen.queryByRole('textbox')).toBeNull();
  const nav = await navigation();
  expect(places(nav)).toEqual([['Home', '/'], ['Results', '/results'], ['Saved tasks', '/saved'], ['Apps', '/apps'], ['History', '/history'], ['New task', '/new'], ['Settings', '/settings']]);
  expect(current(nav)).toEqual(['Home']);
});

it('has New task at its own address, where only New task is the current place', async () => {
  screenWidth(true);
  renderApp('/new', connectedState());
  expect(await screen.findByRole('textbox', { name: 'What would you like Auto-Mate to do?' })).toBeTruthy();
  expect(current(await navigation())).toEqual(['New task']);
});

it('has five items on a phone, and More opens the other three', async () => {
  screenWidth(false);
  const { router } = renderApp('/new', connectedState());
  const nav = await navigation();
  expect(places(nav)).toEqual([['Home', '/'], ['Results', '/results'], ['New task', '/new'], ['Saved', '/saved']]);
  expect(current(nav)).toEqual(['New task']);
  const more = nav.getByRole('button', { name: 'More' });
  await userEvent.click(more);
  const sheet = within(screen.getByRole('dialog', { name: 'More' }));
  expect(places(sheet)).toEqual([['Apps', '/apps'], ['History', '/history'], ['Settings', '/settings']]);
  expect(document.activeElement).toBe(sheet.getByRole('link', { name: 'Apps' }));
  await userEvent.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(more));
  await userEvent.click(more);
  await userEvent.click(screen.getByRole('link', { name: 'Settings' }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/settings'));
  expect(screen.queryByRole('dialog')).toBeNull();
  await waitFor(() => expect(more.getAttribute('aria-current')).toBe('true'));
});

it.each([true, false])('marks Results as the current place, also with a filter on (wide: %s)', async (wide) => {
  screenWidth(wide);
  renderApp('/results?type=tables', connectedState(), { handlers: { 'GET /artifacts': () => ({ items: [], nextCursor: null, hasMore: false }) } });
  expect(await screen.findByRole('heading', { level: 1, name: 'Results' })).toBeTruthy();
  expect(current(await navigation())).toEqual(['Results']);
});

it('hides the places to go during setup, on either width', async () => {
  for (const wide of [true, false]) {
    screenWidth(wide);
    renderApp('/setup', connectedState());
    await screen.findByRole('heading', { name: "You're ready" });
    expect(screen.queryByRole('navigation', { name: 'Main navigation' })).toBeNull();
    cleanup();
  }
});

it('says nothing about a healthy server, and explains one with a problem', async () => {
  const { api, client } = renderApp('/new', connectedState());
  await screen.findByRole('heading', { name: 'New task' });
  await waitFor(() => expect(api.count('GET', '/health')).toBeGreaterThan(0));
  expect(screen.queryByText(/not responding/)).toBeNull();
  api.table['GET /health'] = () => new Failure(500, 'INTERNAL_ERROR', 'no');
  await client.refetchQueries({ queryKey: ['health'] });
  expect((await screen.findByText(/not responding/)).getAttribute('role')).toBe('alert');
});

it('applies the remembered theme when the app opens', async () => {
  localStorage.setItem('automate-theme', 'dark');
  renderApp('/new', connectedState());
  await screen.findByRole('heading', { name: 'New task' });
  expect(document.documentElement.dataset.theme).toBe('dark');
});

it('renders a plain-English not-found page', async () => {
  renderApp('/does-not-exist', connectedState());
  expect(await screen.findByText('Page not found')).toBeTruthy();
});

it('uses the route error boundary without showing a stack trace', async () => {
  vi.stubGlobal('scrollTo', vi.fn());
  const failure = createRoute({ getParentRoute: () => RootRoute, path: '/failure', component: () => { throw new Error('secret stack detail'); } });
  const router = createRouter({ routeTree: RootRoute.addChildren([failure]), history: createMemoryHistory({ initialEntries: ['/failure'] }) });
  render(<QueryClientProvider client={new QueryClient()}><RouterProvider router={router} /></QueryClientProvider>);
  expect(await screen.findByText('This page could not be opened')).toBeTruthy();
  expect(document.body.textContent).not.toContain('secret stack detail');
});
