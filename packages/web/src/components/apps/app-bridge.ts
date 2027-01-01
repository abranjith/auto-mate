// ---------------------------------------------------------------------------
// The page's side of the private channel to an app's frame (FEAT-125).
//
// The frame holds code an AI wrote, so nothing it says is trusted. The bridge
// takes one hello, only from the frame this page opened, and then listens only
// to the private port that came with it. Every message is checked against the
// shared schema. None can name an app: the data store was chosen by the page.
//
// A second document in the frame means that the app tried to go somewhere else.
// The port is closed before the page is told, so the new document gets nothing.
// An app that leaves while it is still loading causes only one load event. Then
// the helper's own word that it loaded is what is missing.
// ---------------------------------------------------------------------------

import { Value } from '@sinclair/typebox/value';
import {
  APP_CLOSE_WAIT_MS, APP_HELLO, APP_MAX_MESSAGES_PER_SECOND, APP_MAX_REQUESTS_PER_SECOND, AppMessageSchema, MAX_APP_DATA_BYTES, boundAppProblem,
  type AppMessage, type AppProblem, type AppReply, type AppSaveRefusal, type AppSaveResult,
} from '@automate/core';
import type { AppDataStore } from './app-data-store';

/** How long the helper's messages may arrive after the frame's load event. Without a hello, what loaded is not the app. */
const HELPER_WAIT_MS = 2_000;

/** What happens to the data, for the line outside the frame. */
export type SavingState = { readonly kind: 'saving' } | { readonly kind: 'saved' } | { readonly kind: 'not_saving'; readonly reason: AppSaveRefusal | 'load_failed' | 'stopped' };

/** What the bridge tells the page. */
export interface AppBridgeEvents {
  /** The app's document finished loading. */
  onLoaded?(): void;
  /** Something went wrong in the app. */
  onProblem?(problem: AppProblem): void;
  /** The app tried to open another page. The channel is closed. */
  onLeft?(): void;
  /** What the frame shows is not the app, because it could not be read. */
  onUnreachable?(): void;
  onSaving?(state: SavingState): void;
}
export interface AppBridgeOptions extends AppBridgeEvents {
  readonly window: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  readonly frame: Pick<HTMLIFrameElement, 'contentWindow' | 'addEventListener' | 'removeEventListener'>;
  readonly store: AppDataStore;
  readonly now?: () => number;
}

/** Counts what happens within one second. */
class PerSecond {
  private start = Number.NEGATIVE_INFINITY;
  private count = 0;
  add(now: number): number {
    if (now - this.start >= 1_000) { this.start = now; this.count = 0; }
    this.count += 1;
    return this.count;
  }
}

/** Write a value as JSON, or say why it cannot be kept. */
function measure(value: unknown): AppSaveRefusal | null {
  try {
    const text = JSON.stringify(value) as string | undefined;
    if (text === undefined) return 'failed';
    return new TextEncoder().encode(text).length > MAX_APP_DATA_BYTES ? 'too_large' : null;
  } catch { return 'failed'; }
}

/** One frame's channel. Make a new one for each frame. */
export class AppBridge {
  private port: MessagePort | null = null;
  private greeted = false;
  private documents = 0;
  private closed = false;
  /** The app's own document said that it loaded. */
  private loaded = false;
  private helperTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly messages = new PerSecond();
  private readonly requests = new PerSecond();
  /** The newest value that is not on its way yet, with every request that waits for it. */
  private waiting: { value: unknown; ids: number[] } | null = null;
  private saving: Promise<void> | null = null;
  private onFlushed: (() => void) | null = null;

  constructor(private readonly options: AppBridgeOptions) {}

  /** Start listening. Call it before the frame can load. */
  start(): void {
    this.options.window.addEventListener('message', this.hear);
    this.options.frame.addEventListener('load', this.frameLoaded);
  }

  /** Stop listening and close the channel. */
  close(): void {
    this.closed = true;
    clearTimeout(this.helperTimer);
    this.options.window.removeEventListener('message', this.hear);
    this.options.frame.removeEventListener('load', this.frameLoaded);
    this.closePort();
  }

  /** Ask the app for its last change and wait until it is saved, for a limited time. */
  async finish(): Promise<void> {
    if (!this.port) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((resolve) => { timer = setTimeout(resolve, APP_CLOSE_WAIT_MS); });
    const flushed = new Promise<void>((resolve) => { this.onFlushed = resolve; });
    this.reply({ type: 'flush' });
    await Promise.race([flushed.then(() => this.saving), limit]);
    clearTimeout(timer);
  }

  private readonly hear = (event: MessageEvent): void => {
    if (event.source === null || event.source !== this.options.frame.contentWindow || event.origin !== 'null') return;
    if (event.data !== APP_HELLO || event.ports.length !== 1) return;
    this.greeted = true;
    this.options.window.removeEventListener('message', this.hear);
    this.port = event.ports[0]!;
    this.port.onmessage = ({ data }: MessageEvent) => this.receive(data);
  };

  private readonly frameLoaded = (): void => {
    this.documents += 1;
    if (this.documents > 1) { this.close(); this.options.onLeft?.(); return; }
    if (!this.loaded) this.helperTimer = setTimeout(this.missing, HELPER_WAIT_MS);
  };

  /** The frame loaded something that never said so: the app left early, or was never there. */
  private readonly missing = (): void => {
    if (this.loaded) return;
    this.close();
    if (this.greeted) this.options.onLeft?.(); else this.options.onUnreachable?.();
  };

  private closePort(): void {
    if (this.port) { this.port.onmessage = null; this.port.close(); }
    this.port = null;
  }

  private reply(message: AppReply): void { this.port?.postMessage(message); }

  private receive(data: unknown): void {
    if (this.messages.add(this.now()) > APP_MAX_MESSAGES_PER_SECOND) {
      this.closePort();
      this.options.onSaving?.({ kind: 'not_saving', reason: 'stopped' });
      return;
    }
    if (Value.Check(AppMessageSchema, data)) this.act(data);
  }

  private act(message: AppMessage): void {
    switch (message.type) {
      case 'loaded': this.loaded = true; this.options.onLoaded?.(); return;
      case 'flushed': this.onFlushed?.(); return;
      case 'load': void this.load(message.id); return;
      case 'save': this.save(message.id, message.value); return;
      case 'problem': this.options.onProblem?.(boundAppProblem(message));
    }
  }

  private now(): number { return (this.options.now ?? Date.now)(); }
  private tooMany(): boolean { return this.requests.add(this.now()) > APP_MAX_REQUESTS_PER_SECOND; }

  private async load(id: number): Promise<void> {
    let value: unknown = null;
    if (!this.tooMany()) {
      try { value = await this.options.store.load(); }
      catch { if (!this.closed) this.options.onSaving?.({ kind: 'not_saving', reason: 'load_failed' }); }
    }
    this.reply({ type: 'load_result', id, value });
  }

  private save(id: number, value: unknown): void {
    const refusal = this.tooMany() ? 'too_many' : measure(value);
    if (refusal) { this.answer([id], { ok: false, reason: refusal }); return; }
    this.waiting = { value, ids: [...(this.waiting?.ids ?? []), id] };
    this.options.onSaving?.({ kind: 'saving' });
    this.saving ??= this.drain().finally(() => { this.saving = null; });
  }

  /** Save one value at a time. A newer value replaces one that has not left yet. */
  private async drain(): Promise<void> {
    while (this.waiting) {
      const { value, ids } = this.waiting;
      this.waiting = null;
      this.answer(ids, await this.options.store.save(value));
    }
  }

  private answer(ids: readonly number[], result: AppSaveResult): void {
    for (const id of ids) this.reply({ type: 'save_result', id, result });
    if (this.closed || (result.ok && this.waiting)) return;
    this.options.onSaving?.(result.ok ? { kind: 'saved' } : { kind: 'not_saving', reason: result.reason });
  }
}
