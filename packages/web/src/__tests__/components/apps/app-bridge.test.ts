// FEAT-125 TASK-004/006: the page's side of the channel to an app's frame.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_CLOSE_WAIT_MS, MAX_APP_DATA_BYTES, type AppSaveResult } from '@automate/core';
import { AppBridge, type AppBridgeEvents } from '../../../components/apps/app-bridge';
import type { AppDataStore } from '../../../components/apps/app-data-store';
import { deferred } from '../../support/deferred';
import { FakePort, messageFrom } from './app-fixtures';

const contentWindow = {} as Window;
const settle = () => vi.advanceTimersByTimeAsync(0);
function open(store: Partial<AppDataStore> = {}) {
  const host = new EventTarget();
  const frame = Object.assign(new EventTarget(), { contentWindow });
  const events = { onLoaded: vi.fn(), onProblem: vi.fn(), onLeft: vi.fn(), onUnreachable: vi.fn(), onSaving: vi.fn() } satisfies AppBridgeEvents;
  const data = { load: vi.fn(store.load ?? (async () => 'stored')), save: vi.fn(store.save ?? (async (): Promise<AppSaveResult> => ({ ok: true }))) };
  const bridge = new AppBridge({ window: host as unknown as Window, frame: frame as unknown as HTMLIFrameElement, store: data, ...events });
  bridge.start();
  const hello = () => { const port = new FakePort(); host.dispatchEvent(messageFrom(contentWindow, { ports: [port] })); return port; };
  return { host, frame, events, data, bridge, hello, load: () => frame.dispatchEvent(new Event('load')) };
}
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('the hello', () => {
  it.each([
    ['another window', {}, {}],
    ['no window', null, {}],
    ['an address', contentWindow, { origin: 'http://127.0.0.1:4317' }],
    ['another text', contentWindow, { data: 'hello' }],
    ['no port', contentWindow, { ports: [] }],
    ['two ports', contentWindow, { ports: [new FakePort(), new FakePort()] }],
  ])('is ignored from %s, and the right one still counts', (_case, source, patch) => {
    const { host, hello, events } = open();
    const event = messageFrom(source, patch);
    host.dispatchEvent(event);
    for (const port of (event as unknown as { ports: FakePort[] }).ports) expect(port.onmessage).toBeNull();
    hello().say({ type: 'loaded' });
    expect(events.onLoaded).toHaveBeenCalledOnce();
  });

  it('is taken once', () => {
    const { hello } = open();
    hello();
    expect(hello().onmessage).toBeNull();
  });

  it('is not heard after closing', () => {
    const { bridge, hello } = open();
    bridge.close();
    expect(hello().onmessage).toBeNull();
  });
});

describe('the frame', () => {
  it('closes the channel before it tells the page that the app opened something else', () => {
    const { hello, load, events } = open();
    const port = hello();
    load();
    expect(port.closed).toBe(false);
    events.onLeft.mockImplementation(() => { expect(port.closed).toBe(true); });
    load();
    expect(events.onLeft).toHaveBeenCalledOnce();
    load();
    expect(events.onLeft).toHaveBeenCalledOnce();
  });

  it('says that what loaded is not the app when no hello follows', async () => {
    const { load, events } = open();
    load();
    await vi.advanceTimersByTimeAsync(1_999);
    expect(events.onUnreachable).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(events.onUnreachable).toHaveBeenCalledOnce();
  });

  it('accepts a hello that arrives just after the load', async () => {
    const { load, hello, events } = open();
    load(); hello().say({ type: 'loaded' });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(events.onUnreachable).not.toHaveBeenCalled();
    expect(events.onLeft).not.toHaveBeenCalled();
  });

  it('notices an app that left before it had loaded, which causes only one load', async () => {
    const { load, hello, events } = open();
    const port = hello(); load();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(events.onLeft).toHaveBeenCalledOnce();
    expect(events.onUnreachable).not.toHaveBeenCalled();
    expect(port.closed).toBe(true);
  });
});

describe('messages', () => {
  it.each([null, 'loaded', {}, { type: 'delete' }, { type: 'load' }, { type: 'load', id: 0 }, { type: 'load', id: 1, appId: 2 }, { type: 'save', id: 1, value: 1, appId: 2 }, { type: 'problem', kind: 'timeout' }, { type: 'loaded', extra: 1 }])('of an unknown shape are dropped: %j', async (message) => {
    const { hello, events, data } = open();
    const port = hello();
    port.say(message);
    await settle();
    expect(port.sent).toEqual([]);
    for (const spy of [...Object.values(events), data.load, data.save]) expect(spy).not.toHaveBeenCalled();
  });

  it('pass on a problem without a name the app made up', () => {
    const { hello, events } = open();
    hello().say({ type: 'problem', kind: 'error', errorName: 'my secret', line: 3 });
    expect(events.onProblem).toHaveBeenCalledWith({ kind: 'error', line: 3 });
  });

  it('close the channel above 100 in one second, and not at 100', () => {
    const { hello, events } = open();
    const port = hello();
    for (let count = 0; count < 100; count += 1) port.say('noise');
    expect(port.closed).toBe(false);
    port.say('noise');
    expect(port.closed).toBe(true);
    expect(events.onSaving).toHaveBeenCalledWith({ kind: 'not_saving', reason: 'stopped' });
  });

  it('may go on forever at a normal pace', async () => {
    const { hello } = open();
    const port = hello();
    for (let second = 0; second < 5; second += 1) { for (let count = 0; count < 100; count += 1) port.say('noise'); await vi.advanceTimersByTimeAsync(1_000); }
    expect(port.closed).toBe(false);
  });
});

describe('loading and saving', () => {
  it('answers a load with what is stored', async () => {
    const port = open().hello();
    port.say({ type: 'load', id: 4 });
    await settle();
    expect(port.sent).toEqual([{ type: 'load_result', id: 4, value: 'stored' }]);
  });

  it('answers null and says so when the stored value could not be read', async () => {
    const { hello, events } = open({ load: () => Promise.reject(new Error('down')) });
    const port = hello();
    port.say({ type: 'load', id: 1 });
    await settle();
    expect(port.sent).toEqual([{ type: 'load_result', id: 1, value: null }]);
    expect(events.onSaving).toHaveBeenCalledWith({ kind: 'not_saving', reason: 'load_failed' });
  });

  it('has one save on its way, and then sends only the newest value', async () => {
    const first = deferred<AppSaveResult>();
    const answers = [first.promise, Promise.resolve<AppSaveResult>({ ok: true })];
    const { hello, data, events } = open({ save: () => answers.shift()! });
    const port = hello();
    for (const id of [1, 2, 3]) port.say({ type: 'save', id, value: id });
    await settle();
    expect(data.save.mock.calls).toEqual([[1]]);
    expect(events.onSaving).toHaveBeenLastCalledWith({ kind: 'saving' });
    first.resolve({ ok: true });
    await settle();
    expect(data.save.mock.calls).toEqual([[1], [3]]);
    expect(port.sent).toEqual([1, 2, 3].map((id) => ({ type: 'save_result', id, result: { ok: true } })));
    expect(events.onSaving.mock.calls.filter(([state]) => (state as { kind: string }).kind === 'saved')).toHaveLength(1);
  });

  it.each([['conflict'], ['failed'], ['unavailable']] as const)('passes on %s', async (reason) => {
    const { hello, events } = open({ save: async () => ({ ok: false, reason }) });
    const port = hello();
    port.say({ type: 'save', id: 1, value: 1 });
    await settle();
    expect(port.sent).toEqual([{ type: 'save_result', id: 1, result: { ok: false, reason } }]);
    expect(events.onSaving).toHaveBeenLastCalledWith({ kind: 'not_saving', reason });
  });

  it('measures the value in bytes, and saves one that just fits', async () => {
    const { hello, data } = open();
    const port = hello();
    port.say({ type: 'save', id: 1, value: 'é'.repeat((MAX_APP_DATA_BYTES - 2) / 2) });
    await settle();
    port.say({ type: 'save', id: 2, value: `${'é'.repeat((MAX_APP_DATA_BYTES - 2) / 2)}a` });
    await settle();
    expect(data.save).toHaveBeenCalledOnce();
    expect(port.sent).toEqual([{ type: 'save_result', id: 1, result: { ok: true } }, { type: 'save_result', id: 2, result: { ok: false, reason: 'too_large' } }]);
  });

  it('refuses a value that can not be written as JSON', async () => {
    const circle: Record<string, unknown> = {}; circle.self = circle;
    const { hello, data } = open();
    const port = hello();
    [circle, undefined, 10n].forEach((value, index) => { port.say({ type: 'save', id: index + 1, value }); });
    await settle();
    expect(data.save).not.toHaveBeenCalled();
    expect(port.sent).toEqual([1, 2, 3].map((id) => ({ type: 'save_result', id, result: { ok: false, reason: 'failed' } })));
  });

  it('answers 10 requests in a second, refuses more, and starts again in the next', async () => {
    const { hello, data } = open();
    const port = hello();
    for (let id = 1; id <= 10; id += 1) port.say({ type: 'load', id });
    port.say({ type: 'save', id: 11, value: 1 });
    await settle();
    expect(data.load).toHaveBeenCalledTimes(10);
    expect(port.sent).toContainEqual({ type: 'save_result', id: 11, result: { ok: false, reason: 'too_many' } });
    await vi.advanceTimersByTimeAsync(1_000);
    port.say({ type: 'save', id: 12, value: 1 });
    await settle();
    expect(data.save).toHaveBeenCalledOnce();
  });
});

describe('finishing', () => {
  it('asks for the last change and waits until it is saved', async () => {
    const saving = deferred<AppSaveResult>(); const done = vi.fn();
    const { hello, bridge } = open({ save: () => saving.promise });
    const port = hello();
    void bridge.finish().then(done);
    expect(port.sent).toEqual([{ type: 'flush' }]);
    port.say({ type: 'save', id: 1, value: 'last' });
    port.say({ type: 'flushed' });
    await settle();
    expect(done).not.toHaveBeenCalled();
    saving.resolve({ ok: true });
    await settle();
    expect(done).toHaveBeenCalledOnce();
  });

  it('stops waiting for an app that does not answer', async () => {
    const done = vi.fn(); const { hello, bridge } = open();
    hello();
    void bridge.finish().then(done);
    await vi.advanceTimersByTimeAsync(APP_CLOSE_WAIT_MS - 1);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledOnce();
  });

  it('has nothing to wait for before the hello', async () => { await expect(open().bridge.finish()).resolves.toBeUndefined(); });
});
