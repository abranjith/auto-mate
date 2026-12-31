/**
 * The connection against the real Pi runtime, with invented providers.
 * Pi's own file store, key resolution, and sign-in run here; no network is used.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pino from 'pino';
import type { SignInNotice } from '@automate/core';
import type { SignInPrompt, SignInRequest } from '../../provider-connection';
import { PiConnection, type PiConnectionOptions } from './pi-connection';
import { account, errorReply, fakePiProvider, okReply, runtimeWith } from './testing/fake-pi-provider';

const temporary: string[] = [];
const fetchSpy = vi.spyOn(globalThis, 'fetch');
beforeEach(() => {
  fetchSpy.mockReset().mockRejectedValue(new Error('network access is forbidden in this test'));
  // The developer's own keys must not decide what these tests see.
  for (const name of Object.keys(process.env)) if (/_(API_KEY|TOKEN|KEY)$/.test(name)) vi.stubEnv(name, '');
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllEnvs();
  temporary.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

/** A connection over a temporary data root and a temporary personal Pi folder. */
function setup(options: Partial<PiConnectionOptions> = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'automate-connection-'));
  temporary.push(root);
  const piDir = path.join(root, 'pi');
  const personalDir = path.join(root, 'personal');
  mkdirSync(piDir);
  mkdirSync(personalDir);
  vi.stubEnv('PI_CODING_AGENT_DIR', personalDir);
  const lines: string[] = [];
  const connection = new PiConnection({
    piDir, managedAuthPath: path.join(piDir, 'auth.json'), modelsPath: path.join(piDir, 'models.json'), sessionStagingDir: path.join(piDir, 'sessions'),
    getInstallationId: () => 'installation-1', logger: pino({ level: 'debug' }, { write: (line: string) => { lines.push(line); } }), homeDir: root,
    createModelRuntime: runtimeWith(fakePiProvider({ envVar: 'ACME_TEST_VAR' })), ...options,
  });
  const managed = path.join(piDir, 'auth.json');
  const personal = path.join(personalDir, 'auth.json');
  return { root, connection, managed, personal, lines, writePersonal: (value: unknown) => writeFileSync(personal, typeof value === 'string' ? value : JSON.stringify(value)) };
}

/** A sign-in request that answers each question from a list. */
function answering(answers: readonly string[], patch: Partial<SignInRequest> = {}) {
  const questions: SignInPrompt[] = [];
  const notices: SignInNotice[] = [];
  const remaining = [...answers];
  const request: SignInRequest = { provider: 'acme', method: 'api_key', signal: new AbortController().signal, ask: (prompt) => { questions.push(prompt); return Promise.resolve(remaining.shift() ?? ''); }, announce: (notice) => { notices.push(notice); }, ...patch };
  return { request, questions, notices };
}

const MANAGED = { mode: 'managed' } as const;
const PERSONAL = { mode: 'personal-pi' } as const;
const live = () => new AbortController().signal;

describe('PiConnection.catalog', () => {
  it('shows a provider this app has never heard of, with the names, methods, and variable Pi reports', async () => {
    const { connection } = setup();
    vi.stubEnv('ACME_TEST_VAR', 'k-from-the-environment');
    const [first] = await connection.catalog(MANAGED, null);
    expect(first).toMatchObject({ id: 'acme', label: 'Acme AI', credentialAvailable: true, credentialSource: 'environment', signIn: [{ method: 'api_key', label: 'Acme API key' }] });
    expect(first?.models.map(({ label }) => label)).toEqual(['ACME-SMALL', 'ACME-LARGE']);
    expect(JSON.stringify(first)).not.toContain('k-from-the-environment');
  });
  it('lists every other provider in alphabetical order, without one that has no model', async () => {
    const { connection } = setup();
    const labels = (await connection.catalog(MANAGED, null)).map(({ label }) => label);
    expect(labels.length).toBeGreaterThan(5);
    expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b, 'en')));
    expect((await connection.catalog(MANAGED, null)).every(({ models }) => models.length > 0)).toBe(true);
  });
  it('offers both methods, the account first, and only an account where that is all there is', async () => {
    const login = () => Promise.resolve(account('a'));
    const both = setup({ createModelRuntime: runtimeWith(fakePiProvider({ oauthLogin: login })) });
    expect((await both.connection.catalog(MANAGED, null)).find(({ id }) => id === 'acme')?.signIn).toEqual([{ method: 'oauth', label: 'Sign in with Acme' }, { method: 'api_key', label: 'Acme API key' }]);
    const only = setup({ createModelRuntime: runtimeWith(fakePiProvider({ oauthLogin: login, keyLogin: null })) });
    expect((await only.connection.catalog(MANAGED, null)).find(({ id }) => id === 'acme')?.signIn.map(({ method }) => method)).toEqual(['oauth']);
  });
  it('says when a saved sign-in and an environment variable both exist, and uses the saved one', async () => {
    const { connection, writePersonal } = setup();
    writePersonal({ acme: { type: 'api_key', key: 'k-saved' } });
    const entry = async () => (await connection.catalog(PERSONAL, null)).find(({ id }) => id === 'acme');
    expect(await entry()).not.toHaveProperty('alsoInEnvironment');
    vi.stubEnv('ACME_TEST_VAR', 'k-from-the-environment');
    expect(await entry()).toMatchObject({ credentialSource: 'personal-pi', alsoInEnvironment: true });
  });
  it('is empty, and logged without a reason, when Pi cannot be opened', async () => {
    const { connection, lines } = setup({ createModelRuntime: () => Promise.reject(new Error('secret detail')) });
    await expect(connection.catalog(MANAGED, null)).resolves.toEqual([]);
    expect(lines.join('')).toContain('could not be read');
    expect(lines.join('')).not.toContain('secret detail');
  });
});

describe('the suggested model', () => {
  const suggested = async (options: Partial<PiConnectionOptions>, current: { provider: string; model: string } | null = null) => {
    const { connection } = setup(options);
    vi.stubEnv('ACME_TEST_VAR', 'k');
    return (await connection.catalog(MANAGED, current)).find(({ id }) => id === 'acme')?.suggestedModel;
  };
  it('keeps the current model when it belongs to the provider', async () => {
    await expect(suggested({ startingModel: () => Promise.resolve({ provider: 'acme', model: 'acme-small' }) }, { provider: 'acme', model: 'acme-large' })).resolves.toBe('acme-large');
  });
  it('does not keep a model the provider no longer has, or one of another provider', async () => {
    const startingModel = () => Promise.resolve({ provider: 'acme', model: 'acme-small' });
    await expect(suggested({ startingModel }, { provider: 'acme', model: 'retired' })).resolves.toBe('acme-small');
    await expect(suggested({ startingModel }, { provider: 'other', model: 'acme-large' })).resolves.toBe('acme-small');
  });
  it("uses the provider's recommendation without asking which model Pi starts with", async () => {
    const startingModel = vi.fn();
    await expect(suggested({ startingModel, createModelRuntime: runtimeWith(fakePiProvider({ envVar: 'ACME_TEST_VAR', defaultModel: 'acme-large' })) })).resolves.toBe('acme-large');
    expect(startingModel).not.toHaveBeenCalled();
  });
  it('suggests nothing when Pi starts with another provider, or cannot say', async () => {
    await expect(suggested({ startingModel: () => Promise.resolve({ provider: 'other', model: 'x' }) })).resolves.toBeNull();
    await expect(suggested({ startingModel: () => Promise.reject(new Error('no')) })).resolves.toBeNull();
  });
  it('asks the real Pi for its starting model, sending and writing nothing', async () => {
    const reply = vi.fn(okReply);
    const { connection, root } = setup({ createModelRuntime: runtimeWith(fakePiProvider({ envVar: 'ACME_TEST_VAR', reply })) });
    await expect(connection.startingChoice()).resolves.toBeNull();
    vi.stubEnv('ACME_TEST_VAR', 'k');
    await expect(connection.startingChoice()).resolves.toMatchObject({ provider: 'acme' });
    expect(reply).not.toHaveBeenCalled();
    expect(existsSync(path.join(root, 'pi', 'sessions'))).toBe(false);
  });
});

describe("the person's own Pi sign-in", () => {
  it('is found where PI_CODING_AGENT_DIR points, by name, without a path or a secret', async () => {
    const { connection, writePersonal, root } = setup();
    writePersonal({ acme: { type: 'api_key', key: 'personal-key' }, unknown: { type: 'api_key', key: 'x' }, broken: { type: 'other' } });
    const found = await connection.findPersonalSignIn(PERSONAL);
    expect(found).toEqual([{ id: 'acme', label: 'Acme AI' }]);
    expect(JSON.stringify(found)).not.toContain(path.basename(root));
  });
  it('is found in a file the person named', async () => {
    const { connection, root } = setup();
    const authPath = path.join(root, 'elsewhere.json');
    writeFileSync(authPath, JSON.stringify({ acme: { type: 'oauth', access: 'a', refresh: 'b', expires: 1 } }));
    await expect(connection.findPersonalSignIn({ mode: 'personal-pi', authPath })).resolves.toHaveLength(1);
  });
  it.each([['malformed', '{"acme":'], ['empty', '{}'], ['a list', '[]'], ['null', 'null'], ['a text', '"acme"']])('counts as not found when the file is %s', async (_label, content) => {
    const { connection, writePersonal } = setup();
    writePersonal(content);
    await expect(connection.findPersonalSignIn(PERSONAL)).resolves.toEqual([]);
  });
  it('is not looked for in a file that does not exist, and none is created', async () => {
    const { connection, personal } = setup();
    await expect(connection.findPersonalSignIn(PERSONAL)).resolves.toEqual([]);
    await expect(connection.credentialSource('acme', PERSONAL)).resolves.toBe('unavailable');
    await expect(connection.check({ provider: 'acme', model: 'acme-small', auth: PERSONAL })).resolves.toMatchObject({ status: 'no_credential' });
    expect(readdirSync(path.dirname(personal))).toEqual([]);
  });
  it('runs no key command while it is only being found', async () => {
    const { connection, writePersonal, root } = setup();
    const marker = path.join(root, 'command-ran');
    writePersonal({ acme: { type: 'api_key', key: `!node -e "require('fs').writeFileSync(process.argv[1],'')" "${marker.replaceAll('\\', '/')}"` } });
    await expect(connection.findPersonalSignIn(PERSONAL)).resolves.toHaveLength(1);
    expect(existsSync(marker)).toBe(false);
  });
  it('is byte-identical after being found, listed, and checked, and becomes unavailable when deleted', async () => {
    const { connection, writePersonal, personal } = setup();
    writePersonal('{\n   "acme": {"type":"api_key","key":"personal-key"} }');
    const before = readFileSync(personal);
    await connection.findPersonalSignIn(PERSONAL);
    await connection.catalog(PERSONAL, null);
    await expect(connection.check({ provider: 'acme', model: 'acme-small', auth: PERSONAL })).resolves.toMatchObject({ status: 'works' });
    await expect(connection.credentialSource('acme', PERSONAL)).resolves.toBe('personal-pi');
    expect(readFileSync(personal).equals(before)).toBe(true);
    rmSync(personal);
    await expect(connection.credentialSource('acme', PERSONAL)).resolves.toBe('unavailable');
    expect(existsSync(personal)).toBe(false);
  });
  it("changes only through Pi's own renewal, and only that entry", async () => {
    const refresh = () => Promise.resolve(account('renewed-access', { refresh: 'renewed-refresh' }));
    const { connection, writePersonal, personal } = setup({ createModelRuntime: runtimeWith(fakePiProvider({ oauthLogin: () => Promise.resolve(account('x')), refresh })) });
    const other = { type: 'api_key', key: 'untouched' };
    writePersonal({ other, acme: account('old', { expires: Date.now() - 1000 }) });
    await expect(connection.check({ provider: 'acme', model: 'acme-small', auth: PERSONAL })).resolves.toMatchObject({ status: 'works' });
    expect(JSON.parse(readFileSync(personal, 'utf8'))).toMatchObject({ other, acme: { access: 'renewed-access', refresh: 'renewed-refresh' } });
  });
});

describe('keeping a key', () => {
  it.each(['!echo x', '$HOME', '${HOME}', 'a$$b', '$!x', '!$HOME', 'plain-key', '$', '!'])('stores %s so Pi reads back exactly what was typed', async (typed) => {
    const seen: (string | undefined)[] = [];
    const { connection } = setup({ createModelRuntime: runtimeWith(fakePiProvider({ reply: (key) => { seen.push(key); return okReply(); } })) });
    const key = await connection.tryKey(answering([typed]).request);
    await expect(key.check('acme-small', live())).resolves.toMatchObject({ status: 'works' });
    await key.save(live());
    await expect(connection.check({ provider: 'acme', model: 'acme-small', auth: MANAGED })).resolves.toMatchObject({ status: 'works' });
    expect(seen).toEqual([typed, typed]);
  });
  it('writes nothing until it is saved', async () => {
    const { connection, managed } = setup();
    const key = await connection.tryKey(answering(['typed-key']).request);
    await key.check('acme-small', live());
    expect(existsSync(managed)).toBe(false);
    await key.save(live());
    expect(readFileSync(managed, 'utf8')).toContain('typed-key');
  });
  it('asks three questions in order, one of them a choice, and repeats the answers when saving', async () => {
    const keyLogin = async (interaction: Parameters<NonNullable<Parameters<typeof fakePiProvider>[0]>['keyLogin'] & object>[0]) => {
      const region = await interaction.prompt({ type: 'select', message: 'Region?', options: [{ id: 'eu', label: 'Europe', description: 'Frankfurt' }, { id: 'us', label: 'America' }] });
      const team = await interaction.prompt({ type: 'text', message: 'Team?', placeholder: 'team-1' });
      return { type: 'api_key' as const, key: await interaction.prompt({ type: 'secret', message: 'Key?' }), env: { REGION: region, TEAM: team } };
    };
    const { connection, managed } = setup({ createModelRuntime: runtimeWith(fakePiProvider({ keyLogin })) });
    const { request, questions } = answering(['eu', 'team-$9', 'k$1']);
    await (await connection.tryKey(request)).save(live());
    expect(questions).toEqual([
      { type: 'select', message: 'Region?', options: [{ id: 'eu', label: 'Europe', description: 'Frankfurt' }, { id: 'us', label: 'America' }] },
      { type: 'text', message: 'Team?', placeholder: 'team-1' },
      { type: 'secret', message: 'Key?' },
    ]);
    expect(JSON.parse(readFileSync(managed, 'utf8'))).toEqual({ acme: { type: 'api_key', key: 'k$$1', env: { REGION: 'eu', TEAM: 'team-$9' } } });
  });
  it('refuses to save when Pi asks something else the second time', async () => {
    let calls = 0;
    const keyLogin = async (interaction: { prompt(prompt: { type: 'text' | 'secret'; message: string }): Promise<string> }) => { calls += 1; return { type: 'api_key' as const, key: await interaction.prompt({ type: calls === 1 ? 'secret' : 'text', message: 'x' }) }; };
    const { connection, managed } = setup({ createModelRuntime: runtimeWith(fakePiProvider({ keyLogin })) });
    const key = await connection.tryKey(answering(['k']).request);
    await expect(key.save(live())).rejects.toThrow('different question');
    expect(existsSync(managed) ? readFileSync(managed, 'utf8') : '{}').toBe('{}');
  });
  it('suggests a model for a key that is not saved yet', async () => {
    const { connection } = setup({ createModelRuntime: runtimeWith(fakePiProvider({ defaultModel: 'acme-large' })) });
    expect((await connection.tryKey(answering(['k']).request)).suggestedModel).toBe('acme-large');
  });
  it("removes only from Auto-Mate's own store, and says what still supplies a key", async () => {
    const { connection, managed, writePersonal, personal } = setup();
    writePersonal({ acme: { type: 'api_key', key: 'personal-key' } });
    const before = readFileSync(personal);
    await (await connection.tryKey(answering(['k']).request)).save(live());
    vi.stubEnv('ACME_TEST_VAR', 'k-env');
    await expect(connection.credentialSource('acme', MANAGED)).resolves.toBe('managed');
    await expect(connection.removeCredential('acme')).resolves.toEqual({ removed: true, remainingSource: 'environment' });
    await expect(connection.removeCredential('acme')).resolves.toEqual({ removed: false, remainingSource: 'environment' });
    vi.stubEnv('ACME_TEST_VAR', '');
    await expect(connection.removeCredential('acme')).resolves.toEqual({ removed: false, remainingSource: null });
    expect(JSON.parse(readFileSync(managed, 'utf8'))).toEqual({});
    expect(readFileSync(personal).equals(before)).toBe(true);
  });
});

describe('PiConnection.check', () => {
  const check = async (options: Partial<PiConnectionOptions> & { reply?: NonNullable<Parameters<typeof fakePiProvider>[0]>['reply'] }, model = 'acme-small') => {
    const { reply, ...rest } = options;
    const made = setup({ createModelRuntime: runtimeWith(fakePiProvider({ envVar: 'ACME_TEST_VAR', ...(reply ? { reply } : {}) })), ...rest });
    vi.stubEnv('ACME_TEST_VAR', 'very-secret-key-value');
    return { ...made, result: await made.connection.check({ provider: 'acme', model, auth: MANAGED }) };
  };
  it('works when a reply arrives, also one cut off by the length limit', async () => {
    expect((await check({})).result).toMatchObject({ status: 'works', code: null, provider: 'acme', model: 'acme-small' });
    expect((await check({ reply: () => ({ ...okReply(), stopReason: 'length' }) })).result.status).toBe('works');
  });
  it.each([
    ['503 Service Unavailable: overloaded', 'temporary', 'AGENT_PROVIDER_UNAVAILABLE'],
    ['401 invalid x-api-key', 'refused', 'AGENT_REQUEST_REFUSED'],
    ['insufficient_quota: add credit', 'refused', 'AGENT_REQUEST_REFUSED'],
    ['', 'refused', 'AGENT_REQUEST_REFUSED'],
  ])('reads "%s" as %s, in its own words', async (message, status, code) => {
    const { result } = await check({ reply: () => errorReply(message) });
    expect(result).toMatchObject({ status, code });
    if (message) expect(result.message).not.toContain(message);
    expect(result.technicalMessage).toBe(message || undefined);
  });
  it('scrubs the key from the technical message, shortens a very long one, and logs neither', async () => {
    const { result, lines } = await check({ reply: (key) => errorReply(`bad key ${key} ${'x '.repeat(5000)}`) });
    expect(result.technicalMessage).toContain('bad key [redacted]');
    expect(result.technicalMessage!.length).toBeLessThan(2_100);
    expect(JSON.stringify(result) + lines.join('')).not.toContain('very-secret-key-value');
    expect(lines.join('')).not.toContain('bad key');
  });
  it('names an unknown model', async () => { expect((await check({}, 'retired')).result.status).toBe('model_unknown'); });
  it('reads a request nobody answers as temporary, and stops it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      let signal: AbortSignal | undefined;
      const { result } = await check({ checkTimeoutMs: 60_000, reply: (_key, given) => { signal = given; vi.advanceTimersByTime(60_000); return new Promise(() => undefined); } });
      expect(result.status).toBe('temporary');
      expect(signal?.aborted).toBe(true);
    } finally { vi.useRealTimers(); }
  });
  it('turns a runtime that cannot be opened into a result', async () => {
    const { connection } = setup({ createModelRuntime: () => Promise.reject(new Error('broken')) });
    await expect(connection.check({ provider: 'acme', model: 'acme-small', auth: MANAGED })).resolves.toMatchObject({ status: 'refused', technicalMessage: 'broken' });
  });
  it("passes on the caller's own cancellation", async () => {
    const { connection } = setup();
    const controller = new AbortController();
    controller.abort(new Error('stopped by the person'));
    await expect(connection.check({ provider: 'acme', model: 'acme-small', auth: MANAGED }, controller.signal)).rejects.toThrow('stopped by the person');
  });
  it('writes no agent-session folder', async () => {
    const { root } = await check({});
    expect(readdirSync(root)).not.toContain('agent-sessions');
  });
});

describe('an account sign-in', () => {
  const withAccount = (oauthLogin: NonNullable<Parameters<typeof fakePiProvider>[0]>['oauthLogin'], refresh?: NonNullable<Parameters<typeof fakePiProvider>[0]>['refresh']) => setup({ createModelRuntime: runtimeWith(fakePiProvider({ oauthLogin: oauthLogin!, ...(refresh ? { refresh } : {}) })) });
  const request = (patch: Partial<SignInRequest> = {}) => answering(['pasted-code'], { method: 'oauth', ...patch });

  it('is saved by Pi, with the installation id and our name available to it', async () => {
    let identity: unknown;
    const { connection, managed } = withAccount((_interaction, options) => { identity = { id: options?.getDeviceId?.(), name: options?.agentName }; return Promise.resolve(account('access-1')); });
    await connection.signInWithAccount(request().request);
    expect(identity).toEqual({ id: 'installation-1', name: 'Auto-Mate' });
    expect(JSON.parse(readFileSync(managed, 'utf8'))).toMatchObject({ acme: { type: 'oauth', access: 'access-1' } });
    await expect(connection.credentialSource('acme', MANAGED)).resolves.toBe('managed');
  });
  it('announces links and codes, and drops a link that is not https', async () => {
    const { connection } = withAccount((interaction) => {
      interaction.notify({ type: 'auth_url', url: 'https://acme.example/login', instructions: 'Sign in there.' });
      interaction.notify({ type: 'auth_url', url: 'http://acme.example/login' });
      interaction.notify({ type: 'device_code', userCode: 'AB-12', verificationUri: 'javascript:alert(1)', expiresInSeconds: 60 });
      interaction.notify({ type: 'info', message: 'Read this', links: [{ url: 'https://acme.example/help' }, { url: 'file:///etc/passwd', label: 'bad' }] });
      interaction.notify({ type: 'progress', message: 'Waiting…' });
      return Promise.resolve(account('a'));
    });
    const made = request();
    await connection.signInWithAccount(made.request);
    expect(made.notices).toEqual([
      { type: 'auth_url', url: 'https://acme.example/login', instructions: 'Sign in there.' },
      { type: 'auth_url', url: null },
      { type: 'device_code', userCode: 'AB-12', url: null, expiresAt: expect.stringMatching(/^\d{4}-/) },
      { type: 'info', message: 'Read this', links: [{ url: 'https://acme.example/help', label: 'https://acme.example/help' }] },
      { type: 'progress', message: 'Waiting…' },
    ]);
  });
  it('replaces a key saved for the same provider', async () => {
    const { connection, managed } = withAccount(() => Promise.resolve(account('access-1')));
    await (await connection.tryKey(answering(['old-key']).request)).save(live());
    await connection.signInWithAccount(request().request);
    expect(readFileSync(managed, 'utf8')).not.toContain('old-key');
  });
  it('keeps the old credential when it is cancelled, and tells Pi to stop', async () => {
    const controller = new AbortController();
    let stopped = false;
    const { connection, managed } = withAccount((interaction) => new Promise((_resolve, reject) => { interaction.signal.addEventListener('abort', () => { stopped = true; reject(new Error('aborted')); }); controller.abort(new Error('cancelled')); }));
    await (await connection.tryKey(answering(['old-key']).request)).save(live());
    await expect(connection.signInWithAccount(request({ signal: controller.signal }).request)).rejects.toThrow('cancelled');
    expect(stopped).toBe(true);
    expect(readFileSync(managed, 'utf8')).toContain('old-key');
  });
  it('is renewed and saved before a request when it has run out', async () => {
    const { connection, managed } = withAccount(() => Promise.resolve(account('old', { expires: Date.now() - 1000 })), () => Promise.resolve(account('renewed')));
    await connection.signInWithAccount(request().request);
    await expect(connection.check({ provider: 'acme', model: 'acme-small', auth: MANAGED })).resolves.toMatchObject({ status: 'works' });
    expect(readFileSync(managed, 'utf8')).toContain('renewed');
  });
  it('says so when it cannot be renewed, without repeating a token', async () => {
    const { connection } = withAccount(() => Promise.resolve(account('old-access-token', { refresh: 'old-refresh-token', expires: Date.now() - 1000 })), (credential) => Promise.reject(new Error(`refused ${credential.refresh}`)));
    await connection.signInWithAccount(request().request);
    const result = await connection.check({ provider: 'acme', model: 'acme-small', auth: MANAGED });
    expect(result).toMatchObject({ status: 'not_renewed', code: 'AGENT_SIGN_IN_EXPIRED' });
    expect(JSON.stringify(result)).not.toContain('old-refresh-token');
  });
});
