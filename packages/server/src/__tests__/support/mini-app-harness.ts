// Shared test support for mini apps (FEAT-125): files the AI could send, the
// scripts that send them, and a whole app over HTTP. Not a test file.
import { sha256Hex, type AppCandidate, type AppData, type AppDetail } from '@automate/core';
import type { FakeAgentScript, FakeAgentStep } from '../../agent/testing/fake-agent-provider';
import { COMPLETED } from './generation-harness';
import { startFullApp, type FullApp, type FullAppOptions } from './history-app';

/** A complete small app. The word appears only in its HTML, for "never logged" checks. */
export const appHtml = (word = 'HTML-SENTINEL') => `<!doctype html>\n<title>Tips</title>\n<label>Bill <input></label><p>${word}</p><script>automate.load().then(() => automate.save({ bill: 1 }));</script>`;
/** A file the check refuses for two reasons. */
export const BROKEN_HTML = '<!doctype html>\n<form></form><script>localStorage.clear()</script>';

/** The step that sends one file. */
export function submitStep(html = appHtml(), details: { readonly name?: string; readonly summary?: string } = {}): FakeAgentStep {
  return { call: { tool: 'submit_app', args: { name: details.name ?? 'Tip calculator', summary: details.summary ?? 'Works out a tip.', html } } };
}
/** One AI session that runs these steps. */
export const session = (...steps: FakeAgentStep[]): FakeAgentScript => ({ events: [], steps, result: COMPLETED });
/** One AI session that only answers in words. */
export const ANSWER: FakeAgentScript = { events: [{ type: 'assistant_text', text: 'About 15 percent.', at: '2027-01-01T00:00:00.000Z' }], result: COMPLETED };

/** What came back from a request: its status and its JSON, or its text. */
export interface Answer<T = unknown> { readonly status: number; readonly body: T; readonly headers: Headers }

/** The whole app with no task of its own file, and short ways to drive it. */
export async function startMiniApps(options: FullAppOptions = {}) {
  const full: FullApp = await startFullApp({ files: [], scripts: () => [session(submitStep())], ...options });
  const { h, base } = full;
  async function call<T = unknown>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer<T>> {
    const response = await fetch(`${base}${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await response.text();
    return { status: response.status, headers: response.headers, body: (response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text) as T };
  }
  /** Wait until nothing is working on any run. */
  async function settle(): Promise<void> {
    const ids = () => (h.store.connection.client.prepare('select id from execution').all() as { id: number }[]).map(({ id }) => id);
    for (const id of ids()) await h.settledPhases(id);
  }
  /** Create a task over HTTP and wait for its run. @returns Its run's id. */
  async function ask(prompt = 'Make me a tip calculator', ...script: FakeAgentScript[]): Promise<number> {
    if (script.length) h.provider.enqueue(script);
    const created = await call<{ execution: { id: number } }>('POST', '/api/tasks', { prompt });
    if (created.status !== 201) throw new Error(`The task was not created: ${JSON.stringify(created.body)}`);
    await settle();
    return created.body.execution.id;
  }
  /** Report the result of the opening check for the run's own file. */
  async function check(executionId: number, problem?: AppCandidate['openProblem']) {
    const { body } = await call<AppCandidate>('GET', `/api/executions/${executionId}/app`);
    return call<AppCandidate>('POST', `/api/executions/${executionId}/app/open-check`, { sha256: body.sha256, result: problem ? 'failed' : 'passed', ...(problem ? { problem } : {}) });
  }
  const keep = (executionId: number, appName?: string) => call<{ savedApp?: { appId: number; versionNumber: number } }>('POST', `/api/executions/${executionId}/review`, { verdict: 'accepted', ...(appName === undefined ? {} : { appName }) });
  const reject = (executionId: number, feedback = 'The total is wrong.') => call<{ retryExecutionId: number | null }>('POST', `/api/executions/${executionId}/review`, { verdict: 'rejected', feedback });
  /** Ask for an app, check it, and keep it. @returns The app's id and its run's id. */
  async function makeApp(name = 'Tips', html = appHtml()): Promise<{ appId: number; executionId: number }> {
    const executionId = await ask('Make me a tip calculator', session(submitStep(html)));
    await check(executionId);
    return { appId: (await keep(executionId, name)).body.savedApp!.appId, executionId };
  }
  /** Ask for a change and wait for its run. */
  async function change(appId: number, request: string, html: string): Promise<number> {
    h.provider.enqueue([session(submitStep(html))]);
    const started = await call<{ executionId: number }>('POST', `/api/apps/${appId}/changes`, { request });
    if (started.status !== 201) throw new Error(`The change was not started: ${JSON.stringify(started.body)}`);
    await settle();
    return started.body.executionId;
  }
  const detail = async (appId: number) => (await call<AppDetail>('GET', `/api/apps/${appId}`)).body;
  const data = async (appId: number) => (await call<AppData>('GET', `/api/apps/${appId}/data`)).body;
  const save = (appId: number, value: unknown, expectedRevision: number) => call<{ revision: number }>('PUT', `/api/apps/${appId}/data`, { value, expectedRevision });
  const rows = <T = Record<string, unknown>>(sql: string, ...args: (string | number)[]) => h.store.connection.client.prepare(sql).all(...args) as T[];
  const lastPrompt = () => h.provider.sessions.at(-1)!.prompts[0]!;
  return { ...full, call, settle, ask, check, keep, reject, makeApp, change, detail, data, save, rows, lastPrompt, digest: sha256Hex };
}
export type MiniApps = Awaited<ReturnType<typeof startMiniApps>>;
