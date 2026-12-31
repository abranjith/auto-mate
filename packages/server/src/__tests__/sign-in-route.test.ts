/** The sign-in endpoints over a real port: shapes, caching, the origin guard, and what must not leak. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pino, { type Logger } from 'pino';
import { Value } from '@sinclair/typebox/value';
import { CurrentSignInResponseSchema, ERROR_CODES, RemoveCredentialResponseSchema, SignInStateSchema, type AgentEvent, type SignInState } from '@automate/core';
import { createApp } from '../app';
import { createAgentProvider, createAgentServices } from '../agent/index';
import { PiConnection } from '../agent/adapters/pi/pi-connection';
import { account, errorReply, fakePiProvider, okReply, runtimeWith } from '../agent/adapters/pi/testing/fake-pi-provider';
import { ScriptedConnection } from '../agent/testing/scripted-connection';
import { ensureAppDirectories, getAppPaths } from '../config/app-paths';
import type { ProviderConnection } from '../agent/provider-connection';

const KEY = 'zq-do-not-leak-0123456789';
const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const step of cleanup.splice(0).reverse()) await step(); vi.unstubAllEnvs(); });

async function boot(makeConnection: (paths: ReturnType<typeof getAppPaths>) => ProviderConnection = () => new ScriptedConnection()) {
  const root = mkdtempSync(path.join(tmpdir(), 'automate-sign-in-route-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const paths = getAppPaths(root);
  ensureAppDirectories(paths);
  const lines: string[] = [];
  const logger = pino({ level: 'trace' }, { write: (line: string) => { lines.push(line); } });
  const connection = makeConnection(paths);
  const services = createAgentServices({ paths, logger, getInstallationId: () => 'i', connection, restrictKeyFolder: () => Promise.resolve(true) });
  const serverConfig = { host: '127.0.0.1', port: 0, logLevel: 'silent', maxConcurrentExecutions: 5, allowedOrigins: [], nodeEnv: 'test' };
  const app = createApp({ logger, dataRoot: root, version: 'test', paths, getSchemaVersion: () => '1', agent: { services }, serverConfig });
  const server: Server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  cleanup.push(async () => { await services.signIns.close(); server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No test port');
  serverConfig.port = address.port;
  const base = `http://127.0.0.1:${address.port}`;
  const responses: string[] = [];
  const call = async (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(`${base}${url}`, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) });
    const text = await response.text();
    responses.push(text);
    return { status: response.status, cache: response.headers.get('cache-control'), body: JSON.parse(text) as { signIn: SignInState; error: { code: string; message: string } } };
  };
  const until = (phase: SignInState['phase']) => vi.waitFor(async () => { const { body } = await call('GET', '/api/agent/sign-ins/current'); expect(body.signIn.phase).toBe(phase); return body.signIn; }, { interval: 5, timeout: 5_000 });
  return { root, paths, logger, services, connection, lines, responses, call, until };
}
const START = { provider: 'acme', method: 'api_key' };

describe('the sign-in endpoints', () => {
  it('walk through a key from the first question to the saved sign-in', async () => {
    const { call, until } = await boot();
    expect((await call('GET', '/api/agent/sign-ins/current')).body).toEqual({ signIn: null });
    const started = await call('POST', '/api/agent/sign-ins', START);
    expect(started).toMatchObject({ status: 201, cache: 'no-store' });
    expect(Value.Check(SignInStateSchema, started.body.signIn)).toBe(true);
    const { id, question } = started.body.signIn;
    expect(await call('POST', `/api/agent/sign-ins/${id}/answers`, { questionId: question!.id, value: KEY })).toMatchObject({ status: 200, cache: 'no-store' });
    await until('saved');
    expect(Value.Check(CurrentSignInResponseSchema, (await call('GET', '/api/agent/sign-ins/current')).body)).toBe(true);
    const removed = await call('DELETE', '/api/agent/credentials/acme');
    expect(Value.Check(RemoveCredentialResponseSchema, removed.body)).toBe(true);
    expect(removed.body).toEqual({ removed: true, remainingSource: null });
  });
  it('cancels, and answers 404 for a sign-in that is gone', async () => {
    const { call } = await boot();
    const { body } = await call('POST', '/api/agent/sign-ins', START);
    expect((await call('DELETE', `/api/agent/sign-ins/${body.signIn.id}`)).body.signIn.phase).toBe('cancelled');
    for (const [method, url, payload] of [['DELETE', '/api/agent/sign-ins/x', undefined], ['POST', '/api/agent/sign-ins/x/save-anyway', undefined], ['POST', '/api/agent/sign-ins/x/answers', { questionId: 'q', value: 'v' }]] as const) {
      expect(await call(method, url, payload)).toMatchObject({ status: 404, body: { error: { code: ERROR_CODES.NOT_FOUND } } });
    }
  });
  it('refuse a request from another website', async () => {
    const { call } = await boot();
    for (const [method, url] of [['POST', '/api/agent/sign-ins'], ['POST', '/api/agent/use-personal-sign-in'], ['POST', '/api/agent/check'], ['DELETE', '/api/agent/credentials/acme']] as const) {
      expect((await call(method, url, START, { origin: 'https://evil.example' })).status).toBe(403);
    }
  });
  it.each([
    ['an unknown field', { ...START, key: KEY }], ['a missing method', { provider: 'acme' }], ['broken JSON', `{"provider":"acme","value":"${KEY}"`], ['a body that is too large', { ...START, value: KEY.repeat(100_000) }],
  ])('refuse %s without repeating the body anywhere', async (_label, body) => {
    const { call, lines, responses } = await boot();
    const { status } = await call('POST', '/api/agent/sign-ins', body);
    expect([400, 413]).toContain(status);
    expect(responses.join('') + lines.join('')).not.toContain(KEY);
  });
});

/** Every file below a folder. */
function filesBelow(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => { const full = path.join(dir, name); return statSync(full).isDirectory() ? filesBelow(full) : [full]; });
}

/** Keep the developer's own Pi sign-in out of a test. @returns The empty folder used in its place. */
function emptyPersonalPi(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'automate-personal-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  vi.stubEnv('PI_CODING_AGENT_DIR', dir);
  return dir;
}
type Paths = ReturnType<typeof getAppPaths>;
/** Pi's own connection code over an invented provider. */
const piConnection = (made: Paths, runtime: ReturnType<typeof runtimeWith>) => new PiConnection({
  piDir: made.piDir, managedAuthPath: made.piAuthFile, modelsPath: made.piModelsFile, sessionStagingDir: made.piSessionStagingDir,
  getInstallationId: () => 'i', logger: pino({ level: 'silent' }), createModelRuntime: runtime,
});
/** Run one real session with the saved sign-in. @returns Everything a run would store. */
async function runSession(paths: Paths, logger: Logger, runtime: ReturnType<typeof runtimeWith>) {
  const provider = createAgentProvider({ paths, logger, overrides: { createModelRuntime: runtime } });
  const session = await provider.open({ executionId: '1', sessionDir: path.join(paths.root, 'agent-sessions', '1'), cwd: paths.root, model: { provider: 'acme', id: 'acme-small' }, auth: { mode: 'managed' }, systemPrompt: 'Be brief.' });
  const events: AgentEvent[] = [];
  session.subscribe((event) => { events.push(event); });
  const result = await session.run('hello');
  await session.close();
  return { result, stored: JSON.stringify({ events, result }) };
}
const holding = (root: string, secret: string) => filesBelow(root).filter((file) => readFileSync(file, 'utf8').includes(secret));

it("leaves a typed key in Auto-Mate's own sign-in file and nowhere else, also when the AI service repeats it", async () => {
  const personalDir = emptyPersonalPi();
  let refuse = true;
  const seen: (string | undefined)[] = [];
  const reply = (key: string | undefined) => { seen.push(key); return refuse ? errorReply(`401: the key ${key} is wrong`) : okReply(); };
  const runtime = runtimeWith(fakePiProvider({ defaultModel: 'acme-small', reply }));
  const { root, paths, logger, lines, responses, call, until } = await boot((made) => piConnection(made, runtime));
  const type = async () => { const { body } = await call('POST', '/api/agent/sign-ins', START); await call('POST', `/api/agent/sign-ins/${body.signIn.id}/answers`, { questionId: body.signIn.question!.id, value: KEY }); };
  await type();
  const refused = await until('not_saved');
  expect(refused.check?.technicalMessage).toContain('[redacted]');
  expect(holding(root, KEY)).toEqual([]);
  refuse = false;
  await type();
  await until('saved');
  await call('POST', '/api/agent/check', {});
  expect(holding(root, KEY)).toEqual([paths.piAuthFile]);
  seen.length = 0;
  const worked = await runSession(paths, logger, runtime);
  expect(worked.result.outcome).toBe('completed');
  expect(seen).toEqual([KEY]);
  refuse = true;
  const failed = await runSession(paths, logger, runtime);
  expect(failed.result.outcome).toBe('failed');
  expect(worked.stored + failed.stored).not.toContain(KEY);
  // Pi keeps its own record of a session, exactly as messages arrive, so the adapter scrubs what Pi writes.
  expect(holding(root, KEY)).toEqual([paths.piAuthFile]);
  expect(responses.join('') + lines.join('')).not.toContain(KEY);
  await call('DELETE', '/api/agent/credentials/acme');
  expect(holding(root, KEY)).toEqual([]);
  expect(existsSync(path.join(personalDir, 'auth.json'))).toBe(false);
});

it('leaves the secrets of an account sign-in in the same one file', async () => {
  emptyPersonalPi();
  const [access, refresh, pasted, code] = ['zq-access-token-0123456789', 'zq-refresh-token-0123456789', 'https://localhost/cb?code=zq-pasted-0123456789', 'ZQ-DEVICE-77'];
  const runtime = runtimeWith(fakePiProvider({
    defaultModel: 'acme-small',
    oauthLogin: async (interaction) => {
      interaction.notify({ type: 'device_code', userCode: code, verificationUri: 'https://acme.example/device?id=zq-link' });
      await interaction.prompt({ type: 'manual_code', message: 'Paste it' });
      return account(access, { refresh });
    },
    reply: (key) => errorReply(`403: ${key} and ${refresh} are not allowed`),
  }));
  const { root, paths, logger, lines, responses, call, until } = await boot((made) => piConnection(made, runtime));
  await call('POST', '/api/agent/sign-ins', { provider: 'acme', method: 'oauth' });
  const waiting = await vi.waitFor(async () => { const { body } = await call('GET', '/api/agent/sign-ins/current'); expect(body.signIn.question).not.toBeNull(); return body.signIn; }, { interval: 5 });
  expect(waiting.notices).toMatchObject([{ type: 'device_code', userCode: code }]);
  await call('POST', `/api/agent/sign-ins/${waiting.id}/answers`, { questionId: waiting.question!.id, value: pasted });
  // The service refused the request, but the account itself was accepted, so it stays saved.
  expect((await until('saved')).check?.status).toBe('refused');
  const run = await runSession(paths, logger, runtime);
  for (const secret of [access, refresh]) expect(holding(root, secret)).toEqual([paths.piAuthFile]);
  for (const secret of [pasted, code, 'zq-link']) { expect(holding(root, secret)).toEqual([]); expect(lines.join('')).not.toContain(secret); }
  for (const secret of [access, refresh, pasted]) expect(responses.join('') + lines.join('') + run.stored).not.toContain(secret);
});
