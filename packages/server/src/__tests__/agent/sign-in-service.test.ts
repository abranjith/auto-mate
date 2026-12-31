import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pino from 'pino';
import { Value } from '@sinclair/typebox/value';
import { DEFAULT_AGENT_CONFIG, ERROR_CODES, MAX_SIGN_IN_ANSWER_CHARS, SignInStateSchema, ValidationError, type ConnectionStatus, type SignInState } from '@automate/core';
import { AgentConfigStore, SignInService } from '../../agent/index';
import type { SignInRequest } from '../../agent/provider-connection';
import { ScriptedConnection, catalogEntry, type ScriptedConnectionOptions } from '../../agent/testing/scripted-connection';
import { ensureAppDirectories, getAppPaths } from '../../config/app-paths';

const KEY = 'typed-key-1234567890';
const temporary: string[] = [];
const open: SignInService[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((service) => service.close()));
  temporary.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
  vi.useRealTimers();
});

function setup(options: ScriptedConnectionOptions & { restricted?: boolean } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'automate-sign-in-'));
  temporary.push(root);
  const paths = getAppPaths(root);
  ensureAppDirectories(paths);
  const lines: string[] = [];
  const logger = pino({ level: 'debug' }, { write: (line: string) => { lines.push(line); } });
  const configStore = new AgentConfigStore({ paths, logger });
  const connection = new ScriptedConnection(options);
  const checks: ConnectionStatus[] = [];
  const onChange = vi.fn();
  const restrictKeyFolder = vi.fn(() => Promise.resolve(options.restricted ?? true));
  const service = new SignInService({ connection, configStore, restrictKeyFolder, onCheck: ({ status }) => { checks.push(status); }, onChange, logger, timeLimitMs: 60_000 });
  open.push(service);
  return { service, connection, configStore, checks, onChange, restrictKeyFolder, lines };
}
/** Wait until the open sign-in reaches a phase. */
const reaches = (service: SignInService, phase: SignInState['phase']) => vi.waitFor(() => { const state = service.current(); expect(state?.phase).toBe(phase); return state!; }, { interval: 1 });
/** Start with a key and answer its one question. */
async function typeKey(service: SignInService, value = KEY, model?: string) {
  const state = await service.start({ provider: 'acme', method: 'api_key', ...(model ? { model } : {}) });
  return service.answer(state.id, state.question!.id, value);
}

describe('signing in with a key', () => {
  it('asks what Pi asks, checks the key, saves it, and uses it', async () => {
    const { service, connection, configStore, checks, restrictKeyFolder } = setup();
    const first = await service.start({ provider: 'acme', method: 'api_key' });
    expect(Value.Check(SignInStateSchema, first)).toBe(true);
    expect(first).toMatchObject({ phase: 'question', question: { type: 'secret', message: 'Enter Acme API key' } });
    connection.beforeCheck = () => { expect(connection.saved.size).toBe(0); return Promise.resolve(); };
    await service.answer(first.id, first.question!.id, `  ${KEY}\t`);
    await expect(reaches(service, 'saved')).resolves.toMatchObject({ question: null, check: { status: 'works' }, permissionsRestricted: true });
    expect(connection.checks).toEqual([{ key: KEY, model: 'acme-small' }]);
    expect(connection.saved.has('acme')).toBe(true);
    expect(configStore.require()).toMatchObject({ provider: 'acme', model: 'acme-small', auth: { mode: 'managed' } });
    expect(checks).toEqual(['works']);
    expect(restrictKeyFolder).toHaveBeenCalled();
  });
  it.each(['temporary', 'model_unknown'] as const)('saves a key when the check ends in %s, because that does not mean it is wrong', async (status) => {
    const { service, connection } = setup();
    connection.answer = () => status;
    await typeKey(service);
    await expect(reaches(service, 'saved')).resolves.toMatchObject({ check: { status } });
  });
  it('keeps a refused key out of the store, and the old one in it', async () => {
    const { service, connection, configStore } = setup();
    configStore.save({ ...DEFAULT_AGENT_CONFIG, provider: 'acme', model: 'acme-large' });
    connection.saved.add('acme');
    connection.answer = () => 'refused';
    const { id } = await typeKey(service, KEY, 'acme-small');
    await expect(reaches(service, 'not_saved')).resolves.toMatchObject({ check: { status: 'refused', code: ERROR_CODES.AGENT_REQUEST_REFUSED } });
    await expect(service.cancel(id)).resolves.toMatchObject({ phase: 'cancelled' });
    expect(configStore.require().model).toBe('acme-large');
    expect(connection.saved.has('acme')).toBe(true);
  });
  it('saves a refused key only when asked to, once', async () => {
    const { service, connection, checks } = setup();
    connection.answer = () => 'refused';
    const { id } = await typeKey(service);
    await reaches(service, 'not_saved');
    expect(connection.saved.size).toBe(0);
    await expect(service.saveAnyway(id)).resolves.toMatchObject({ phase: 'saved', check: { status: 'refused' } });
    expect(connection.saved.has('acme')).toBe(true);
    expect(checks).toEqual(['refused']);
    await expect(service.saveAnyway(id)).rejects.toThrow(ValidationError);
  });
  it('asks for a model when Pi suggests none, from the list Pi gives', async () => {
    const { service, connection, configStore } = setup({ entries: [catalogEntry({ suggestedModel: null })] });
    const { id } = await typeKey(service);
    const state = await reaches(service, 'choose_model');
    expect(state.question?.options).toEqual([{ id: 'acme-small', label: 'Acme Small' }, { id: 'acme-large', label: 'Acme Large' }]);
    await expect(service.answer(id, state.question!.id, 'retired')).rejects.toThrow('Choose one of the options.');
    await service.answer(id, state.question!.id, 'acme-large');
    await reaches(service, 'saved');
    expect(connection.checks).toEqual([{ key: KEY, model: 'acme-large' }]);
    expect(configStore.require().model).toBe('acme-large');
  });
  it('says when the folder could not be closed to others, and saves anyway', async () => {
    const { service } = setup({ restricted: false });
    await typeKey(service);
    await expect(reaches(service, 'saved')).resolves.toMatchObject({ permissionsRestricted: false });
  });
});

describe('what can be typed', () => {
  it.each([
    ['nothing', '   ', 'cannot be empty'], ['a line break', 'one\ntwo', 'line break'], ['a control character', 'a\u0007b', 'hidden character'], ['a null byte', 'a\u0000b', 'hidden character'],
    ['a Unicode line separator', 'a\u2028b', 'line break'], ['too much', 'x'.repeat(MAX_SIGN_IN_ANSWER_CHARS + 1), 'too long'],
  ])('refuses %s without repeating it, and keeps the question open', async (_label, value, message) => {
    const { service, connection } = setup();
    const state = await service.start({ provider: 'acme', method: 'api_key' });
    const failure = await service.answer(state.id, state.question!.id, value).catch((cause: unknown) => cause as Error);
    expect(failure).toBeInstanceOf(ValidationError);
    expect((failure as Error).message).toContain(message);
    if (value.trim()) expect((failure as Error).message).not.toContain(value);
    expect(service.current()?.phase).toBe('question');
    expect(connection.checks).toEqual([]);
  });
  it('accepts the longest answer allowed', async () => {
    const { service } = setup();
    await typeKey(service, 'x'.repeat(MAX_SIGN_IN_ANSWER_CHARS));
    await reaches(service, 'saved');
  });
  it('refuses an answer to a question that is gone, and to a sign-in that is over', async () => {
    const { service } = setup();
    const state = await service.start({ provider: 'acme', method: 'api_key' });
    await expect(service.answer(state.id, 'another', KEY)).rejects.toThrow('no longer open');
    await expect(service.answer('another', state.question!.id, KEY)).rejects.toMatchObject({ code: ERROR_CODES.NOT_FOUND });
    await service.answer(state.id, state.question!.id, KEY);
    await expect(service.answer(state.id, state.question!.id, KEY)).rejects.toThrow('no longer open');
  });
  it('refuses a provider, method, or model Pi does not offer, sending nothing', async () => {
    const { service, connection } = setup({ entries: [catalogEntry({ signIn: [{ method: 'oauth', label: 'x' }] })] });
    await expect(service.start({ provider: 'nobody', method: 'api_key' })).rejects.toThrow(ValidationError);
    await expect(service.start({ provider: 'acme', method: 'api_key' })).rejects.toThrow('cannot be signed in to this way');
    await expect(service.start({ provider: 'acme', method: 'oauth', model: 'retired' })).rejects.toThrow('model is not available');
    expect(service.current()).toBeNull();
    expect(connection.checks).toEqual([]);
  });
});

describe('ending a sign-in', () => {
  it('starting another one ends the first, which then saves nothing', async () => {
    const { service, connection } = setup();
    let release: () => void = () => undefined;
    connection.beforeCheck = () => new Promise((resolve) => { release = resolve; });
    const first = await typeKey(service);
    await reaches(service, 'checking');
    const starting = service.start({ provider: 'acme', method: 'api_key' });
    await vi.waitFor(() => expect(service.current()?.id).not.toBe(first.id), { interval: 1 });
    expect(connection.saved.size).toBe(0);
    release();
    await starting;
    await expect(reaches(service, 'question')).resolves.toMatchObject({ provider: 'acme' });
    expect(connection.saved.size).toBe(0);
  });
  it('cancelling twice is safe, and the answers are gone', async () => {
    const { service } = setup();
    const { id } = await service.start({ provider: 'acme', method: 'api_key' });
    await expect(service.cancel(id)).resolves.toMatchObject({ phase: 'cancelled', question: null, error: null });
    await expect(service.cancel(id)).resolves.toMatchObject({ phase: 'cancelled' });
  });
  it('runs out of time, saving nothing', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: new Date('2026-12-01T10:00:00.000Z') });
    const { service, connection } = setup();
    const state = await service.start({ provider: 'acme', method: 'api_key' });
    expect(state.expiresAt).toBe('2026-12-01T10:01:00.000Z');
    await vi.advanceTimersByTimeAsync(59_999);
    expect(service.current()?.phase).toBe('question');
    await vi.advanceTimersByTimeAsync(1);
    expect(service.current()?.phase).toBe('expired');
    expect(connection.saved.size).toBe(0);
  });
  it('ends with the server', async () => {
    const { service } = setup();
    await service.close();
    await service.start({ provider: 'acme', method: 'api_key' });
    await service.close();
    expect(service.current()?.phase).toBe('cancelled');
  });
});

describe('signing in with an account', () => {
  const start = (service: SignInService) => service.start({ provider: 'acme', method: 'oauth' });

  it('shows the page to open, takes a pasted code, then checks what Pi saved', async () => {
    const { service, connection, configStore, restrictKeyFolder } = setup({
      accountSignIn: async (request) => {
        request.announce({ type: 'auth_url', url: 'https://acme.example/login' });
        expect(await request.ask({ type: 'manual_code', message: 'Paste the address' }, request.signal)).toBe('the-code');
      },
    });
    const state = await start(service);
    expect(state).toMatchObject({ phase: 'waiting', question: { type: 'manual_code' }, notices: [{ type: 'auth_url', url: 'https://acme.example/login' }] });
    await service.answer(state.id, state.question!.id, 'the-code');
    await expect(reaches(service, 'saved')).resolves.toMatchObject({ check: { status: 'works' } });
    expect(connection.checks).toEqual([{ provider: 'acme', model: 'acme-small', auth: { mode: 'managed' } }]);
    expect(configStore.require().provider).toBe('acme');
    expect(restrictKeyFolder).toHaveBeenCalled();
  });
  it('withdraws the question when the browser finished first', async () => {
    const { service } = setup({
      accountSignIn: async (request) => {
        const browserDone = new AbortController();
        const question = request.ask({ type: 'manual_code', message: 'Paste' }, browserDone.signal).catch(() => 'withdrawn');
        browserDone.abort();
        expect(await question).toBe('withdrawn');
      },
    });
    await start(service);
    await expect(reaches(service, 'saved')).resolves.toMatchObject({ question: null });
  });
  it('keeps only the latest progress line, and at most 20 notices', async () => {
    let announce: SignInRequest['announce'] = () => undefined;
    const { service } = setup({ accountSignIn: (request) => { announce = request.announce; return new Promise((_resolve, reject) => { request.signal.addEventListener('abort', () => reject(new Error('stopped'))); }); } });
    const starting = start(service);
    await vi.waitFor(() => expect(service.current()).not.toBeNull(), { interval: 1 });
    await new Promise((resolve) => setImmediate(resolve));
    announce({ type: 'progress', message: 'one' });
    announce({ type: 'device_code', userCode: 'AB-12', url: null, expiresAt: null });
    await starting;
    announce({ type: 'progress', message: 'two' });
    expect(service.current()?.notices.map((notice) => ('message' in notice ? notice.message : notice.type))).toEqual(['device_code', 'two']);
    for (let index = 0; index < 30; index += 1) announce({ type: 'info', message: `n${index}`, links: [] });
    expect(service.current()?.notices).toHaveLength(20);
  });
  it("explains a failure in our own words, and keeps Pi's apart without what was typed", async () => {
    const { service, lines } = setup({ accountSignIn: async (request) => { const code = await request.ask({ type: 'manual_code', message: 'Paste' }, request.signal); throw new Error(`invalid_grant for ${code}`); } });
    const state = await start(service);
    await service.answer(state.id, state.question!.id, 'secret-code-123456');
    const failed = await reaches(service, 'failed');
    expect(failed.error).toEqual({ code: ERROR_CODES.CONNECTION_ERROR, message: 'The sign-in did not finish. Try again.', technicalMessage: 'invalid_grant for [redacted]' });
    expect(JSON.stringify(failed) + lines.join('')).not.toContain('secret-code-123456');
    expect(lines.join('')).not.toContain('invalid_grant');
  });
  it('mentions another way when Pi had offered a choice', async () => {
    const { service } = setup({ accountSignIn: async (request) => { await request.ask({ type: 'select', message: 'How?', options: [{ id: 'browser', label: 'Browser' }, { id: 'device', label: 'Code' }] }, request.signal); throw new Error('port in use'); } });
    const state = await start(service);
    await service.answer(state.id, state.question!.id, 'browser');
    expect((await reaches(service, 'failed')).error?.message).toContain('Another way to sign in may work.');
  });
  it('is not used when it was cancelled', async () => {
    const { service, connection, configStore } = setup({ accountSignIn: (request) => new Promise((_resolve, reject) => { request.signal.addEventListener('abort', () => reject(new Error('stopped'))); }) });
    const starting = start(service);
    await vi.waitFor(() => expect(service.current()).not.toBeNull(), { interval: 1 });
    await expect(service.cancel(service.current()!.id)).resolves.toMatchObject({ phase: 'cancelled', error: null });
    await expect(starting).resolves.toMatchObject({ phase: 'cancelled' });
    expect(connection.saved.size).toBe(0);
    expect(configStore.load()).toBeNull();
  });
});

describe('what leaves the service', () => {
  it('never contains what was typed: not the state, not the log', async () => {
    const { service, connection, lines } = setup();
    connection.answer = () => 'refused';
    const answered = await typeKey(service);
    const refused = await reaches(service, 'not_saved');
    const saved = await service.saveAnyway(refused.id);
    expect(JSON.stringify([answered, refused, saved])).not.toContain(KEY);
    expect(lines.join('')).not.toContain(KEY);
    expect(lines.join('')).toContain('"outcome":"saved"');
  });
  it('removing a sign-in keeps the selection, and tells the others', async () => {
    const { service, connection, configStore, onChange } = setup({ environment: ['acme'] });
    configStore.save({ ...DEFAULT_AGENT_CONFIG, provider: 'acme', model: 'acme-small' });
    connection.saved.add('acme');
    await expect(service.remove('acme')).resolves.toEqual({ removed: true, remainingSource: 'environment' });
    await expect(service.remove('acme')).resolves.toMatchObject({ removed: false });
    expect(configStore.require().provider).toBe('acme');
    expect(onChange).toHaveBeenCalled();
  });
});
