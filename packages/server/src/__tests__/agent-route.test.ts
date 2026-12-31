import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Value } from '@sinclair/typebox/value';
import {
  AgentAuthUnavailableError, AgentConfigResponseSchema, AgentSessionStartFailedError, ConnectionCheckResponseSchema, ConnectionTestResponseSchema, DEFAULT_AGENT_CONFIG,
  ERROR_CODES, PersonalSignInResponseSchema, ProviderCatalogResponseSchema, ProviderReadinessSchema, UseSignInResponseSchema, type AgentConfig, type AgentError, type ConnectionStatus,
} from '@automate/core';
import pino from 'pino';
import { createApp } from '../app';
import { createAgentServices, runAgentSmoke, type AgentSmokeOptions, type AgentSmokeReport } from '../agent/index';
import { StubPiSession } from '../agent/adapters/pi/testing/stub-pi-session';
import { ScriptedConnection, catalogEntry, type ScriptedConnectionOptions } from '../agent/testing/scripted-connection';
import { ensureAppDirectories, getAppPaths } from '../config/app-paths';

/** Anything that must never appear in an API response. */
const KEY_SHAPES = /sk-[A-Za-z0-9-]{8,}|ghp_[A-Za-z0-9]{8,}|AKIA[0-9A-Z]{16}|Bearer\s+\S+|"(?:apiKey|api_key|token|secret)"\s*:/i;
const CONFIG: AgentConfig = { ...DEFAULT_AGENT_CONFIG, provider: 'acme', model: 'acme-small' };

const servers: Server[] = [];
const temporary: string[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  temporary.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

/** A completed smoke report stub. */
function report(patch: Partial<AgentSmokeReport> = {}): AgentSmokeReport {
  return {
    sessionId: 'session-1',
    logPath: '/data/agent-sessions/connection-test/session-1.jsonl',
    result: { outcome: 'completed', stopReason: 'stop', usage: { turns: 1 } },
    events: [
      { type: 'tool_started', callId: 'c1', tool: 'status', input: {}, at: '2026-09-22T12:00:00.000Z' },
      { type: 'tool_finished', callId: 'c1', tool: 'status', output: 'ok', isError: false, at: '2026-09-22T12:00:01.000Z' },
      { type: 'assistant_text', text: 'The runtime is healthy.', at: '2026-09-22T12:00:02.000Z' },
    ],
    statusToolInvoked: true,
    authSource: 'managed',
    environment: { agentDir: '/data/pi', authPath: '/data/pi/auth.json', modelsPath: '/data/pi/models.json', sessionStagingDir: '/data/pi/sessions', settingsSource: 'in-memory', systemPrompt: 'prompt', appendSystemPrompt: [], extensions: [], skills: [], prompts: [], themes: [], contextFiles: [] },
    promptVersion: 'agent-smoke-v1',
    ...patch,
  };
}

/** A report of a session that ended in an error. */
const failedReport = (error: AgentError) => report({ result: { outcome: 'failed', stopReason: 'error', usage: { turns: 1 } }, statusToolInvoked: false, events: [{ type: 'failed', error, at: '2026-09-22T12:00:00.000Z' }] });

/** Boot the app against a temp data root, with a scripted AI service and smoke runner. */
async function boot(overrides: ScriptedConnectionOptions & { config?: AgentConfig | null; smoke?: (options: AgentSmokeOptions) => Promise<AgentSmokeReport> } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'automate-route-'));
  temporary.push(root);
  const paths = getAppPaths(root);
  ensureAppDirectories(paths);
  const lines: string[] = [];
  const logger = pino({ level: 'debug' }, { write: (line: string) => { lines.push(line); } });
  const connection = new ScriptedConnection(overrides);
  const works: string[] = [];
  const services = createAgentServices({ paths, logger, getInstallationId: () => 'installation-1', connection, onWorks: (provider) => { works.push(provider); }, restrictKeyFolder: () => Promise.resolve(true) });
  if (overrides.config !== null) services.configStore.save(overrides.config ?? CONFIG);
  const app = createApp({
    logger, dataRoot: paths.root, version: '0.1.0', paths, getSchemaVersion: () => '1',
    agent: { services, runSmoke: overrides.smoke ?? (() => Promise.resolve(report())) },
  });
  const server = app.listen(0, '127.0.0.1');
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No test port');
  return { paths, services, connection, works, lines, store: services.configStore, url: `http://127.0.0.1:${address.port}` };
}

/** Issue one request and return the status, body, and correlation id. */
async function call(url: string, path: string, init?: RequestInit) {
  const response = await fetch(`${url}${path}`, { headers: { 'content-type': 'application/json' }, ...init });
  const text = await response.text();
  const body = JSON.parse(text) as Record<string, never> & { error: Record<string, string> };
  return { status: response.status, body, text, correlationId: response.headers.get('x-correlation-id'), cache: response.headers.get('cache-control') };
}
const post = (url: string, path: string, body: unknown = {}) => call(url, path, { method: 'POST', body: JSON.stringify(body) });

describe('GET /api/agent/config', () => {
  it('returns 200 with a schema-valid body', async () => {
    const { url } = await boot();
    const { status, body } = await call(url, '/api/agent/config');
    expect(status).toBe(200);
    expect(Value.Check(AgentConfigResponseSchema, body)).toBe(true);
    expect(body).toMatchObject({ provider: 'acme', model: 'acme-small' });
  });
  it('returns null before anyone has chosen an AI service', async () => {
    const { url } = await boot({ config: null });
    const { status, body } = await call(url, '/api/agent/config');
    expect(status).toBe(200);
    expect(body).toBeNull();
    expect(Value.Check(AgentConfigResponseSchema, body)).toBe(true);
  });
  it('contains no key-shaped string', async () => {
    const { url } = await boot();
    expect((await call(url, '/api/agent/config')).text).not.toMatch(KEY_SHAPES);
  });
  it('reflects a saved selection', async () => {
    const { url, store } = await boot();
    store.save({ ...CONFIG, model: 'acme-large' });
    expect((await call(url, '/api/agent/config')).body).toMatchObject({ model: 'acme-large' });
  });
});

describe('PUT /api/agent/config', () => {
  const put = (url: string, payload: unknown) => call(url, '/api/agent/config', { method: 'PUT', body: JSON.stringify(payload) });
  const valid = { provider: 'acme', model: 'acme-large', thinking: 'high', auth: { mode: 'managed' } };

  it('persists a valid body and returns it with a fresh updatedAt', async () => {
    const { url, store } = await boot();
    const { status, body } = await put(url, valid);
    expect(status).toBe(200);
    expect(body).toMatchObject({ model: 'acme-large', version: 1 });
    expect(body.updatedAt).not.toBe(CONFIG.updatedAt);
    expect(store.require().model).toBe('acme-large');
  });
  it('returns 400 with AGENT_MODEL_NOT_FOUND, and changes nothing', async () => {
    const { url, store } = await boot();
    const { status, body } = await put(url, { ...valid, model: 'nope' });
    expect(status).toBe(400);
    expect(body.error).toMatchObject({ code: ERROR_CODES.AGENT_MODEL_NOT_FOUND });
    expect(store.require().model).toBe('acme-small');
  });
  it('returns 400 with AGENT_CONFIG_INVALID for a personal-pi path that does not exist', async () => {
    const { url } = await boot();
    const { status, body } = await put(url, { ...valid, auth: { mode: 'personal-pi', authPath: join(tmpdir(), 'no-such-auth.json') } });
    expect(status).toBe(400);
    expect(body.error).toMatchObject({ code: ERROR_CODES.AGENT_CONFIG_INVALID });
    expect(String(body.error.message)).toMatch(/does not exist/);
    expect(String(body.error.message)).not.toContain('no-such-auth');
  });
  it('accepts a personal-pi path that does exist', async () => {
    const { url, paths } = await boot();
    const personal = join(paths.root, 'personal-auth.json');
    writeFileSync(personal, '{}');
    const { status, body } = await put(url, { ...valid, auth: { mode: 'personal-pi', authPath: personal } });
    expect(status).toBe(200);
    expect(body.auth).toEqual({ mode: 'personal-pi', authPath: personal });
  });
  it("accepts the person's own Pi sign-in without a path", async () => {
    const { url } = await boot();
    expect((await put(url, { ...valid, auth: { mode: 'personal-pi' } })).body.auth).toEqual({ mode: 'personal-pi' });
  });
  it('forgets an earlier problem, because the selection changed', async () => {
    const { url, connection, services } = await boot();
    connection.saved.add('acme');
    services.readiness.record('refused');
    await put(url, valid);
    expect((await call(url, '/api/agent/readiness')).body).toMatchObject({ status: 'ready' });
  });
  it.each([
    ['an unknown field', { ...valid, apiKey: 'sk-ant-secret' }],
    ['managed with an authPath', { ...valid, auth: { mode: 'managed', authPath: '/x' } }],
    ['an empty model', { ...valid, model: '' }],
    ['a client-supplied updatedAt', { ...valid, updatedAt: '2026-01-01T00:00:00.000Z' }],
  ])('rejects %s with 400 VALIDATION_ERROR', async (_label, payload) => {
    const { url } = await boot();
    const { status, body } = await put(url, payload);
    expect(status).toBe(400);
    expect(body.error).toMatchObject({ code: ERROR_CODES.VALIDATION_ERROR });
  });
  it('carries a correlation id in the error envelope', async () => {
    const { url } = await boot();
    const { body, correlationId } = await put(url, { ...valid, model: '' });
    expect(body.error.correlationId).toBe(correlationId);
    expect(String(body.error.correlationId)).toHaveLength(36);
  });
});

describe('GET /api/agent/providers', () => {
  it('returns what Pi reports in a schema-valid envelope', async () => {
    const { url, connection } = await boot({ entries: [catalogEntry(), catalogEntry({ id: 'other', label: 'Other AI', models: [], suggestedModel: null })] });
    connection.saved.add('acme');
    const { status, body, text, cache } = await call(url, '/api/agent/providers');
    expect(status).toBe(200);
    expect(cache).toBe('no-store');
    expect(Value.Check(ProviderCatalogResponseSchema, body)).toBe(true);
    expect(body.providers).toMatchObject([{ id: 'acme', credentialSource: 'managed' }, { id: 'other', credentialAvailable: false }]);
    expect(text).not.toMatch(KEY_SHAPES);
  });
  it('works before anything is chosen', async () => {
    const { url } = await boot({ config: null });
    expect((await call(url, '/api/agent/providers')).body.providers).toHaveLength(1);
  });
});

describe('readiness', () => {
  const readiness = async (url: string) => (await call(url, '/api/agent/readiness')).body;
  it('is unconfigured without a selection or a sign-in, and ready with one, without sending anything', async () => {
    const empty = await boot({ config: null });
    expect(await readiness(empty.url)).toEqual({ status: 'unconfigured', problem: 'no_credential', checkedAt: null });
    const { url, connection } = await boot();
    expect(await readiness(url)).toMatchObject({ status: 'unconfigured' });
    connection.saved.add('acme');
    const body = await readiness(url);
    expect(body).toEqual({ status: 'ready', problem: null, checkedAt: null });
    expect(Value.Check(ProviderReadinessSchema, body)).toBe(true);
    expect(connection.checks).toEqual([]);
  });
  it.each([['refused', 'failing'], ['not_renewed', 'failing'], ['model_unknown', 'failing'], ['temporary', 'ready'], ['works', 'ready']] as const)('after a check that ended in %s is %s', async (answer, expected) => {
    const { url, connection } = await boot();
    connection.saved.add('acme');
    connection.answer = () => answer;
    await post(url, '/api/agent/check');
    expect(await readiness(url)).toMatchObject({ status: expected, problem: expected === 'failing' ? answer : null });
  });
});

describe('POST /api/agent/check', () => {
  it('reports the status of the selection in use, and tells setup when it works', async () => {
    const { url, connection, works } = await boot();
    connection.saved.add('acme');
    const { status, body } = await post(url, '/api/agent/check');
    expect(status).toBe(200);
    expect(Value.Check(ConnectionCheckResponseSchema, body)).toBe(true);
    expect(body).toMatchObject({ status: 'works', provider: 'acme', model: 'acme-small' });
    expect(works).toEqual(['acme']);
  });
  it('sends nothing when nobody has chosen an AI service', async () => {
    const { url, connection, works } = await boot({ config: null });
    expect((await post(url, '/api/agent/check')).body).toMatchObject({ status: 'no_credential', code: ERROR_CODES.AGENT_AUTH_UNAVAILABLE, provider: null, model: null });
    expect(connection.checks).toEqual([]);
    expect(works).toEqual([]);
  });
});

describe('switching the sign-in', () => {
  it("finds the person's own Pi sign-in by name, without its path", async () => {
    const { url } = await boot({ personal: ['acme'], config: null });
    const { body } = await call(url, '/api/agent/personal-sign-in');
    expect(Value.Check(PersonalSignInResponseSchema, body)).toBe(true);
    expect(body).toEqual({ found: true, providers: [{ id: 'acme', label: 'Acme AI' }] });
  });
  it('uses it after one request, and checks it once', async () => {
    const { url, store, connection } = await boot({ personal: ['acme'], config: null });
    const { body } = await post(url, '/api/agent/use-personal-sign-in');
    expect(Value.Check(UseSignInResponseSchema, body)).toBe(true);
    expect(body).toMatchObject({ outcome: 'used', provider: 'acme', check: { status: 'works' } });
    expect(store.require()).toMatchObject({ provider: 'acme', model: 'acme-small', auth: { mode: 'personal-pi' } });
    expect(connection.checks).toHaveLength(1);
  });
  it('goes back to the separate one', async () => {
    const { url, store, connection } = await boot({ personal: ['acme'], config: { ...CONFIG, auth: { mode: 'personal-pi' } } });
    connection.saved.add('acme');
    expect((await post(url, '/api/agent/use-separate-sign-in')).body).toMatchObject({ outcome: 'used' });
    expect(store.require().auth).toEqual({ mode: 'managed' });
  });
  it.each(['/api/agent/use-personal-sign-in', '/api/agent/use-separate-sign-in'])('%s refuses a body it does not know', async (path) => {
    const { url } = await boot({ personal: ['acme'] });
    expect(await post(url, path, { authPath: '/etc/passwd' })).toMatchObject({ status: 400 });
    expect(await post(url, path, { provider: 'nobody' })).toMatchObject({ status: 400, body: { error: { code: ERROR_CODES.VALIDATION_ERROR } } });
  });
});

describe('POST /api/agent/test-connection', () => {
  const test = (url: string) => post(url, '/api/agent/test-connection');

  it('returns the event counts for a successful session, and records that it works', async () => {
    const { url, works } = await boot();
    const { status, body, text } = await test(url);
    expect(status).toBe(200);
    expect(Value.Check(ConnectionTestResponseSchema, body)).toBe(true);
    expect(body).toMatchObject({ ok: true, status: 'works', statusToolInvoked: true, authSource: 'managed', eventCounts: { tool_started: 1, tool_finished: 1, assistant_text: 1 } });
    expect(text).not.toMatch(KEY_SHAPES);
    expect(works).toEqual(['acme']);
  });
  it('answers without a session when nobody has chosen an AI service', async () => {
    const { url } = await boot({ config: null, smoke: () => Promise.reject(new Error('must not run')) });
    const { status, body } = await test(url);
    expect(status).toBe(200);
    expect(Value.Check(ConnectionTestResponseSchema, body)).toBe(true);
    expect(body).toMatchObject({ ok: false, status: 'no_credential', error: { code: ERROR_CODES.AGENT_AUTH_UNAVAILABLE } });
  });
  it.each<[string, () => Promise<AgentSmokeReport>, ConnectionStatus, string]>([
    ['a missing credential', () => Promise.reject(new AgentAuthUnavailableError()), 'no_credential', ERROR_CODES.AGENT_AUTH_UNAVAILABLE],
    ['a refused request', () => Promise.resolve(failedReport({ code: 'AGENT_REQUEST_REFUSED', message: 'old words', detail: 'HTTP 401' })), 'refused', ERROR_CODES.AGENT_REQUEST_REFUSED],
    ['a temporary failure', () => Promise.resolve(failedReport({ code: 'AGENT_PROVIDER_UNAVAILABLE', message: 'old words', detail: 'HTTP 503' })), 'temporary', ERROR_CODES.AGENT_PROVIDER_UNAVAILABLE],
    ['a session stopped by the limit', () => Promise.resolve(report({ result: { outcome: 'aborted', stopReason: 'aborted', usage: { turns: 0 } }, events: [] })), 'temporary', ERROR_CODES.AGENT_PROVIDER_UNAVAILABLE],
    ['a session that could not start', () => Promise.reject(new AgentSessionStartFailedError('no session file')), 'refused', ERROR_CODES.AGENT_SESSION_START_FAILED],
  ])('explains %s', async (_label, smoke, status, code) => {
    const { url, works } = await boot({ smoke });
    const { status: http, body } = await test(url);
    expect(http).toBe(200);
    expect(body).toMatchObject({ ok: false, status, error: { code } });
    expect(String(body.error.message)).not.toContain('old words');
    expect(works).toEqual([]);
  });
  it("keeps the AI service's own words apart, and out of the log", async () => {
    const { url, lines } = await boot({ smoke: () => Promise.resolve(failedReport({ code: 'AGENT_REQUEST_REFUSED', message: 'x', detail: 'HTTP 401 from the service' })) });
    const { body } = await test(url);
    expect(body.technicalMessage).toBe('HTTP 401 from the service');
    expect(String(body.error.message)).not.toContain('401');
    expect(lines.join('')).not.toContain('HTTP 401');
  });
  it('closes the session even when the run rejects', async () => {
    // The real runAgentSmoke runs here, backed by a stub SDK session whose
    // prompt rejects. Its `finally` must still dispose the session.
    const session = new StubPiSession([], () => Promise.reject(new Error('the provider dropped the connection')));
    const { url } = await boot({
      smoke: (options) => runAgentSmoke({
        ...options,
        overrides: {
          createSession: () => Promise.resolve({ session }),
          createModelRuntime: () => Promise.resolve({
            getProviderAuthStatus: () => ({ configured: true, source: 'stored' }),
            getAuth: () => Promise.resolve({ auth: { apiKey: 'k' } }),
            getModels: () => [{ id: 'acme-small' }],
            getModel: () => ({ id: 'acme-small' }),
            dispose: () => Promise.resolve(),
          } as never),
        },
      }),
    });
    const { status, body } = await test(url);
    expect(status).toBe(200);
    expect(body.ok).toBe(false);
    expect(session.disposeCount).toBe(1);
  });
  it('returns 500 with a correlation id for an unexpected failure', async () => {
    const { url } = await boot({ smoke: () => Promise.reject(new Error('an unexpected internal fault')) });
    const { status, body, correlationId } = await test(url);
    expect(status).toBe(500);
    expect(body.error).toMatchObject({ code: ERROR_CODES.INTERNAL_ERROR, correlationId });
    expect(String(body.error.message)).not.toContain('an unexpected internal fault');
  });
  it('uses the saved selection rather than anything in the request', async () => {
    const seen: string[] = [];
    const { url, store } = await boot({ smoke: (options) => { seen.push(options.model.id); return Promise.resolve(report()); } });
    store.save({ ...CONFIG, model: 'acme-large' });
    const { body } = await test(url);
    expect(body.model).toBe('acme-large');
    expect(seen).toEqual(['acme-large']);
  });
});
