// Shared by the tests of mini apps: what the server says, and the other side of a frame's channel.
// Not a test file: it registers no `describe` blocks.
import { act } from '@testing-library/react';
import { vi } from 'vitest';
import { APP_HELLO, type AppCandidate, type AppDetail, type AppListItem, type AppVersionItem } from '@automate/core';
import { ACME, CONFIG, signedIn, type Handler } from '../../support/fake-api';

export const AT = '2026-12-31T10:00:00.000Z';
export const HOSTILE = '<img src=x onerror=alert(1)>';
export const SHA = 'a'.repeat(64);
export const candidate = (patch: Partial<AppCandidate> = {}): AppCandidate => ({ name: 'Tip calculator', summary: 'Splits a bill.', attempt: 1, byteSize: 2_048, sha256: SHA, openCheck: 'pending', openProblem: null, app: null, outdated: false, ...patch });
export const detail = (patch: Partial<AppDetail> = {}): AppDetail => ({ id: 5, name: 'Chores', pinned: false, createdAt: AT, updatedAt: AT, version: { number: 3, summary: 'A list of chores.', byteSize: 2_048, createdAt: AT }, data: { stored: true, byteSize: 40, revision: 7, updatedAt: AT }, openChange: null, ...patch });
export const listItem = (id: number, patch: Partial<AppListItem> = {}): AppListItem => ({ id, name: `App ${id}`, summary: `Does ${id}.`, versionNumber: 1, pinned: false, ...patch });
export const version = (number: number, patch: Partial<AppVersionItem> = {}): AppVersionItem => ({ number, summary: `Made ${number}.`, createdAt: AT, restoredFrom: null, ...patch });
/** What every page with a sending sentence asks for. */
export const CONNECTED: Record<string, Handler> = {
  'GET /agent/config': () => CONFIG, 'GET /agent/providers': () => ({ providers: [signedIn(ACME)] }), 'GET /agent/readiness': () => ({ status: 'ready', problem: null, checkedAt: null }),
};
export const SENDING = "The app's current file and what you write here are sent to Acme AI. What you saved in the app is not sent.";

/** Say which browser this is. Without an answer, no browser says what it is, as in Firefox. */
export function setBrowser(brand?: string, browserVersion = '159'): void {
  Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: brand === undefined ? undefined : { brands: [{ brand: 'Not A Brand', version: '8' }, { brand, version: browserVersion }] } });
}

/** The page's end of a channel, with what it was told and a way to speak as the app. */
export class FakePort {
  readonly sent: unknown[] = [];
  closed = false;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  postMessage(message: unknown): void { if (!this.closed) this.sent.push(message); }
  close(): void { this.closed = true; }
  say(data: unknown): void { this.onmessage?.({ data }); }
}

/** A window message. jsdom can not send one from a frame, so its parts are set by hand. */
export function messageFrom(source: unknown, patch: { origin?: string; data?: unknown; ports?: readonly unknown[] } = {}): Event {
  return Object.assign(new Event('message'), { source, origin: 'null', data: APP_HELLO, ports: [new FakePort()], ...patch });
}

/** Act as the app in the only frame on the page: say hello, and hand back the channel. */
export function connectApp(): FakePort {
  const port = new FakePort();
  act(() => { window.dispatchEvent(messageFrom(theFrame().contentWindow, { ports: [port] })); });
  return port;
}
export function theFrame(): HTMLIFrameElement {
  const frames = document.querySelectorAll('iframe');
  if (frames.length !== 1) throw new Error(`Expected one frame, found ${frames.length}.`);
  return frames[0]!;
}
/** Speak as the app and let the page react. */
export const say = (port: FakePort, data: unknown): Promise<void> => act(async () => { port.say(data); await Promise.resolve(); });
export const frameLoads = (): void => act(() => { theFrame().dispatchEvent(new Event('load')); });
/** Let time pass without waiting. */
export const pass = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
