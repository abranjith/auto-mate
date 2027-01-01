// The short script Auto-Mate adds to every app page (FEAT-125).
//
// It is the first script in the document, so it makes the private channel before
// any of the app's own code runs. The page around the frame accepts exactly one
// channel, and only from the frame it opened.
//
// It is ONE LINE with no line break, so the line numbers in an error are those of
// the app's own file. It runs in the browser inside the app's frame, and shares
// that page with code the AI wrote: nothing it says is trusted by the page.

import { APP_HELLO, APP_REPLY_TIMEOUT_MS, APP_SAVE_COMBINE_MS } from '@automate/core';

/** Readable source. `buildHelper` joins the lines. Every statement ends with `;` or `}`. */
const SOURCE = `
(() => {
  const channel = new MessageChannel(), port = channel.port1, waiting = new Map();
  let nextId = 1, pending = null;
  const off = { ok: false, reason: 'unavailable' };
  const text = (value) => { try { return typeof value === 'string' ? value.slice(0, 100) : undefined; } catch { return undefined; } };
  const line = (value) => (Number.isInteger(value) && value > 0 && value <= 1000000 ? value : undefined);
  const nameOf = (error) => { try { return text(error && error.name); } catch { return undefined; } };
  const problem = (kind, parts) => { const message = { type: 'problem', kind }; for (const key in parts) if (parts[key] !== undefined) message[key] = parts[key]; port.postMessage(message); };
  const ask = (message, fallback) => new Promise((resolve) => {
    if (parent === window) { resolve(fallback); return; }
    const id = nextId++;
    const timer = setTimeout(() => { waiting.delete(id); resolve(fallback); }, ${APP_REPLY_TIMEOUT_MS});
    waiting.set(id, (answer) => { clearTimeout(timer); waiting.delete(id); resolve(answer); });
    try { port.postMessage({ ...message, id }); } catch { waiting.get(id)({ ok: false, reason: 'failed' }); }
  });
  const flush = () => {
    if (!pending) return;
    const { value, resolvers, timer } = pending;
    pending = null;
    clearTimeout(timer);
    ask({ type: 'save', value }, parent === window ? off : { ok: false, reason: 'failed' }).then((result) => { for (const resolve of resolvers) resolve(result); });
  };
  port.onmessage = ({ data }) => {
    if (data.type === 'flush') { flush(); port.postMessage({ type: 'flushed' }); return; }
    const answer = waiting.get(data.id);
    if (answer) answer(data.type === 'load_result' ? data.value : data.result);
  };
  parent.postMessage('${APP_HELLO}', '*', [channel.port2]);
  addEventListener('error', (event) => problem('error', { errorName: nameOf(event.error), line: line(event.lineno) }));
  addEventListener('unhandledrejection', (event) => problem('rejection', { errorName: nameOf(event.reason) }));
  addEventListener('securitypolicyviolation', (event) => problem('blocked', { directive: text(event.effectiveDirective), line: line(event.lineNumber) }));
  addEventListener('load', () => port.postMessage({ type: 'loaded' }));
  Object.defineProperty(window, 'automate', { value: Object.freeze({
    load: () => ask({ type: 'load' }, null),
    save: (value) => new Promise((resolve) => {
      if (!pending) pending = { resolvers: [], timer: setTimeout(flush, ${APP_SAVE_COMBINE_MS}) };
      pending.value = value;
      pending.resolvers.push(resolve);
    }),
  }) });
})();
`;

/** The helper as one `<script>` element on one line. */
export const APP_HELPER = `<script>${SOURCE.trim().split('\n').map((part) => part.trim()).join(' ')}</script>`;
