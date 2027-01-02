// The whole app over a scripted server, for journeys across pages. Not a test file.
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { vi } from 'vitest';
import type { AgentConfig, HomeSummary, PersonalSignInResponse, ProviderCatalogEntryResponse, ProviderReadiness, RuntimeStatusResponse, SetupEvent, SetupState } from '@automate/core';
import { routeTree } from '../../routeTree.gen';
import { ACME, BOLT, CONFIG, fakeApi, renderWithClient, setupState, signedIn, type Handler } from './fake-api';
import './load-viewers';

/** What the scripted server holds. A test may change it at any time. */
export interface AppState {
  config: AgentConfig | null;
  providers: ProviderCatalogEntryResponse[];
  personal: PersonalSignInResponse;
  readiness: ProviderReadiness;
  setup: SetupState;
  runtime: RuntimeStatusResponse;
  home: HomeSummary;
}
/** What Home shows. Without a patch, nothing was done yet. */
export function homeSummary(patch: Partial<HomeSummary> = {}): HomeSummary {
  return { needsYou: { items: [], hasMore: false }, runningCount: 0, recentResults: { items: [], hasMore: false }, savedTasks: { items: [], hasMore: false }, numbers: { tasksCompleted: 0, savedTaskReruns: 0, filesProduced: 0, handTime: null }, ...patch };
}
export const readyRuntime = (ready = true): RuntimeStatusResponse => ({ pinnedPythonVersion: '3.12.4', script: { ready, environment: null, reason: null }, verify: { ready, environment: null, reason: null }, capabilities: [] });
/** A connected installation that has finished setup. */
export function connectedState(patch: Partial<AppState> = {}): AppState {
  return { config: CONFIG, providers: [signedIn(ACME), BOLT], personal: { found: false, providers: [] }, readiness: { status: 'ready', problem: null, checkedAt: null }, setup: setupState({ connect: true, what_is_sent: true, sample: true }, { finished: true, showOnOpen: false }), runtime: readyRuntime(), home: homeSummary(), ...patch };
}
/** A new installation. */
export function emptyState(patch: Partial<AppState> = {}): AppState {
  return connectedState({ config: null, providers: [ACME, BOLT], readiness: { status: 'unconfigured', problem: null, checkedAt: null }, setup: setupState(), ...patch });
}

const DONE_BY: Partial<Record<SetupEvent, SetupState['steps'][number]['id']>> = { provider_confirmed: 'connect', disclosure_seen: 'what_is_sent' };
/** Apply an event the way the server does. */
function apply(setup: SetupState, event: SetupEvent): SetupState {
  const steps = setup.steps.map((step) => (step.id === DONE_BY[event] ? { ...step, done: true } : step));
  const ends = event === 'finished' || event === 'dismissed';
  return { ...setup, steps, currentStep: steps.find(({ done }) => !done)?.id ?? null, showOnOpen: setup.showOnOpen && !ends, finished: setup.finished || event === 'finished' };
}

/** Render the app at an address. @param path The address. @param state What the server holds. @returns The view, the router, and the recorded calls. */
export function renderApp(path: string, state: AppState, options: { readonly strict?: boolean; readonly handlers?: Record<string, Handler> } = {}) {
  vi.stubGlobal('scrollTo', vi.fn());
  const api = fakeApi({
    'GET /agent/config': () => state.config, 'GET /agent/providers': () => ({ providers: state.providers }),
    'GET /agent/personal-sign-in': () => state.personal, 'GET /agent/readiness': () => state.readiness,
    'GET /agent/sign-ins/current': () => ({ signIn: null }), 'GET /setup': () => state.setup, 'GET /runtime': () => state.runtime, 'GET /home': () => state.home,
    'GET /libraries': () => ({ libraries: [] }), 'GET /health': () => ({ status: 'ok', version: '1', uptimeSeconds: 1, dataRoot: 'data', database: { connected: true, schemaVersion: '7' } }),
    'POST /setup/events': (body) => { state.setup = apply(state.setup, (body as { event: SetupEvent }).event); return state.setup; },
    ...options.handlers,
  });
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }) });
  const view = renderWithClient(<RouterProvider router={router} />, options);
  const events = () => api.calls.filter(({ path: called }) => called === '/setup/events').map(({ body }) => (body as { event: SetupEvent }).event);
  return { ...view, api, router, events };
}
