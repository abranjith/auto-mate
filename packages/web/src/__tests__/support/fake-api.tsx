// A small stand-in for the server, for screens that make several requests.
// Not a test file: it registers no `describe` blocks.
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { vi } from 'vitest';
import type { AgentConfig, ConnectionCheckResponse, ProviderCatalogEntryResponse, SetupState, SignInState } from '@automate/core';

/** What a handler answers: data, or a failure. */
export class Failure { constructor(readonly status: number, readonly code: string, readonly message: string) {} }
export type Handler = (body: unknown, path: string) => unknown;

export interface ApiCall { readonly method: string; readonly path: string; readonly body: unknown }

/** Answer `fetch` from a table of `METHOD /path` handlers, with or without the query. A missing one is a 404. */
export function fakeApi(handlers: Record<string, Handler>) {
  const calls: ApiCall[] = [];
  const table: Record<string, Handler> = { ...handlers };
  const down = { value: false };
  let held: Promise<void> = Promise.resolve();
  /** Hold back the answer to every change until the action is over, so a double click always arrives before it. */
  const whileUnanswered = async (action: () => Promise<void>): Promise<void> => {
    let release = (): void => undefined;
    held = new Promise((resolve) => { release = resolve; });
    try { await action(); } finally { release(); }
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = url.replace(/^\/api/, ''); const method = init.method ?? 'GET';
    const body: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, body });
    if (method !== 'GET') await held;
    if (down.value) throw new TypeError('Failed to fetch');
    const handler = table[`${method} ${path}`] ?? table[`${method} ${path.split('?')[0]}`];
    const result = await (handler ? handler(body, path) : new Failure(404, 'NOT_FOUND', `No handler for ${method} ${path}`));
    if (result instanceof Failure) return new Response(JSON.stringify({ error: { code: result.code, message: result.message } }), { status: result.status });
    return typeof result === 'string' ? new Response(result) : new Response(JSON.stringify(result));
  }));
  return { calls, table, down, whileUnanswered, count: (method: string, path: string) => calls.filter((call) => call.method === method && call.path === path).length, last: (path: string) => calls.filter((call) => call.path === path).at(-1) };
}

/** Render with a query client that never waits before a retry, optionally in strict mode. */
export function renderWithClient(ui: ReactNode, options: { readonly strict?: boolean } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
  return { client, ...render(ui, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>, reactStrictMode: options.strict ?? false }) };
}

export const ACME: ProviderCatalogEntryResponse = {
  id: 'acme', label: 'Acme AI', credentialAvailable: false, credentialSource: 'unavailable', signIn: [{ method: 'oauth', label: 'Sign in with Acme' }, { method: 'api_key', label: 'Acme API key' }],
  models: [{ id: 'acme-old', label: 'Acme Old' }, { id: 'acme-new', label: 'Acme New' }], suggestedModel: null,
};
export const BOLT: ProviderCatalogEntryResponse = { ...ACME, id: 'bolt', label: 'Bolt', signIn: [{ method: 'api_key', label: 'Bolt key' }], models: [{ id: 'bolt-1', label: 'Bolt One' }] };
/** A provider that has a sign-in. */
export const signedIn = (entry: ProviderCatalogEntryResponse, patch: Partial<ProviderCatalogEntryResponse> = {}): ProviderCatalogEntryResponse => ({ ...entry, credentialAvailable: true, credentialSource: 'managed', suggestedModel: entry.models.at(-1)!.id, ...patch });
export const CONFIG: AgentConfig = { version: 1, provider: 'acme', model: 'acme-new', thinking: 'high', auth: { mode: 'managed' }, updatedAt: '2026-01-01T00:00:00.000Z' };
export const WORKS: ConnectionCheckResponse = { status: 'works', code: null, message: 'The connection works.', provider: 'acme', model: 'acme-new' };
export const REFUSED: ConnectionCheckResponse = { status: 'refused', code: 'AGENT_REQUEST_REFUSED', message: 'Refused.', provider: 'acme', model: 'acme-new', technicalMessage: '401 from the provider' };

/** One state of a sign-in. */
export function signInState(patch: Partial<SignInState> = {}): SignInState {
  return { id: 's1', provider: 'acme', method: 'api_key', phase: 'waiting', question: null, notices: [], expiresAt: new Date(Date.now() + 19.5 * 60_000).toISOString(), check: null, error: null, permissionsRestricted: true, ...patch };
}
export const secretQuestion = (id = 'q1') => ({ id, type: 'secret' as const, message: 'Enter Acme API key' });

/** Where setup stands. */
export function setupState(done: Partial<Record<'connect' | 'what_is_sent' | 'sample', boolean>> = {}, patch: Partial<SetupState> = {}): SetupState {
  const steps = (['connect', 'what_is_sent', 'sample'] as const).map((id) => ({ id, done: done[id] ?? false }));
  return { steps, currentStep: steps.find((step) => !step.done)?.id ?? null, showOnOpen: true, finished: false, sampleTask: null, ...patch };
}
