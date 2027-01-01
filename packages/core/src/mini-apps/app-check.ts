// The self-contained check of an app file (FEAT-125).
//
// It reads the submitted text and tells the AI what would not work in the frame,
// while the AI can still fix it. It is a helpful check, not a barrier: unusual
// code gets past it, and the browser's rules are what stop network use.
//
// Every pattern takes time in line with the length of the text. Markup is read by
// a small scanner instead of one pattern, because a page of unclosed tags would
// make such a pattern try every start against the whole rest of the page.

import { utf8ByteLength } from '../ingestion/disclosure-payload';
import { MAX_APP_HTML_BYTES } from './limits';

/** Every rule, in the order problems are reported. */
export const APP_RULES = ['not_a_page', 'too_large', 'outside_file', 'embedded_page', 'network', 'leaves_page', 'browser_storage', 'builds_code', 'form_or_dialog'] as const;
export type AppRule = (typeof APP_RULES)[number];
export interface AppCheckProblem { readonly rule: AppRule; readonly count: number }
export interface AppCheckResult { readonly ok: boolean; readonly problems: readonly AppCheckProblem[] }

/** The doctype an app must start with. The helper goes directly after it. */
export const APP_DOCTYPE = /^\s*<!doctype\s+html\s*>/i;

const FIXES: Readonly<Record<AppRule, string>> = {
  not_a_page: 'Send one complete page that starts with <!doctype html> and has content after it.',
  too_large: `Keep the whole file at or under ${MAX_APP_HTML_BYTES / 1024} KB. Shorten the code or leave out large images.`,
  outside_file: 'Put everything inside the file: no <link>, no <script src>, no CSS @import, no module imports, and no images, fonts, sound, or video from an address. Draw with inline SVG or canvas, or use a data: image.',
  embedded_page: 'Do not put another page inside the app: no <iframe>, <frame>, <object>, <embed>, <base>, or <meta http-equiv="refresh">.',
  network: 'The app has no network. Remove fetch, XMLHttpRequest, WebSocket, EventSource, sendBeacon, and RTCPeerConnection.',
  leaves_page: 'The app must stay on its own page: no links to other addresses, no window.open, and no changing location. Links to "#…" on the same page are fine. Show and hide parts of the page instead.',
  browser_storage: 'localStorage, sessionStorage, indexedDB, and document.cookie do not work here. Keep data with automate.load() and automate.save() instead.',
  builds_code: 'Do not build code from text: no eval, no new Function, and no text passed to setTimeout or setInterval. Pass a function instead.',
  form_or_dialog: 'Forms and pop-ups do nothing here. Use a <button type="button"> with a click handler instead of <form>, and show messages on the page instead of alert, confirm, or prompt.',
};

/**
 * How to fix a problem, worded for the AI.
 * @param rule The rule that refused the file.
 * @returns One or two sentences.
 * @example describeAppProblem('browser_storage') // 'localStorage, … do not work here. …'
 */
export function describeAppProblem(rule: AppRule): string { return FIXES[rule]; }

interface Tag { readonly name: string; readonly attributes: ReadonlyMap<string, string> }
interface Parts { readonly tags: readonly Tag[]; readonly script: string; readonly style: string }

const ATTRIBUTE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title']);
const SCRIPT_TYPE = /^$|javascript|ecmascript|module|babel|jsx|typescript/i;

/** Where a tag ends: the first `>` outside quotes, or the end of the text. */
function tagEnd(html: string, from: number): number {
  let quote = '';
  for (let at = from; at < html.length; at += 1) {
    const char = html[at]!;
    if (quote) { if (char === quote) quote = ''; }
    else if (char === '>') return at;
    else if ((char === '"' || char === "'") && /[=\s]/.test(html[at - 1]!)) quote = char;
  }
  return html.length;
}

function attributesOf(source: string): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  for (const [, name, double, single, bare] of source.matchAll(ATTRIBUTE)) if (!found.has(name!.toLowerCase())) found.set(name!.toLowerCase(), (double ?? single ?? bare ?? '').trim());
  return found;
}

/** Split a page into its tags, its script text, and its style text, in one pass. */
function readPage(html: string): Parts {
  // Only A to Z: lowering other letters can change the length, and with it every position.
  const lower = html.replace(/[A-Z]+/g, (letters) => letters.toLowerCase()), tags: Tag[] = [], script: string[] = [], style: string[] = [];
  let at = 0;
  while ((at = html.indexOf('<', at)) !== -1) {
    if (html.startsWith('<!--', at)) { const end = html.indexOf('-->', at + 4); if (end === -1) break; at = end + 3; continue; }
    const name = /^[a-z][a-z0-9:-]*/.exec(lower.slice(at + 1, at + 40))?.[0];
    if (!name) { at += 1; continue; }
    const end = tagEnd(html, at + 1 + name.length);
    const attributes = attributesOf(html.slice(at + 1 + name.length, end));
    tags.push({ name, attributes });
    for (const [key, value] of attributes) { if (key.startsWith('on')) script.push(value); if (key === 'style') style.push(value); if (key === 'href' && /^javascript:/i.test(value)) script.push(value); }
    at = end + 1;
    if (!RAW_TEXT.has(name)) continue;
    const close = lower.indexOf(`</${name}`, at), stop = close === -1 ? html.length : close;
    if (name === 'script' && SCRIPT_TYPE.test(attributes.get('type') ?? '')) script.push(html.slice(at, stop));
    if (name === 'style') style.push(html.slice(at, stop));
    at = stop;
  }
  return { tags, script: script.join('\n'), style: style.join('\n') };
}

const count = (text: string, pattern: RegExp): number => [...text.matchAll(pattern)].length;
const isInside = (address: string): boolean => address === '' || /^(?:data:|blob:|#)/i.test(address);
const EMBEDDING = new Set(['iframe', 'frame', 'frameset', 'object', 'embed', 'base']);
const DRAWN = new Set(['image', 'use', 'feimage']);

/** A tag the script writes into the page: `<name>` or `<name attribute=`, which a comparison does not look like. */
const written = (names: string): RegExp => new RegExp(`<(?:${names})(?:\\s{0,20}/?>|\\s{1,20}[a-z-]{1,40}=)|createElement\\(\\s{0,20}["'\`](?:${names})["'\`]`, 'gi');
const WRITTEN_FORM = written('form'), WRITTEN_PAGE = written('iframe|frame|object|embed|base'), WRITTEN_LINK = written('link');

/** Uses of a global function, skipping the app's own function of that name. `window.` always means the global one. */
function globalCalls(script: string, name: string): number {
  const own = new RegExp(`(?:\\bfunction\\s{1,20}|\\b(?:const|let|var)\\s{1,20})${name}\\b`).test(script);
  return count(script, new RegExp(`(?<![\\w$.])(?:window|self|globalThis)\\.${name}\\(`, 'g')) + (own ? 0 : count(script, new RegExp(`(?<![\\w$.])${name}\\(`, 'g')));
}

function outsideFiles({ tags, script, style }: Parts): number {
  const inTags = tags.filter(({ name, attributes }) => {
    if (name === 'link' || (name === 'script' && attributes.has('src'))) return true;
    if (EMBEDDING.has(name)) return false;
    const srcset = attributes.get('srcset') ?? '';
    return !isInside(attributes.get('src') ?? '') || !isInside(attributes.get('poster') ?? '') || !isInside(srcset) || /(?:\s|,)(?:https?:)?\/\//i.test(srcset)
      || (DRAWN.has(name) && !isInside(attributes.get('href') ?? attributes.get('xlink:href') ?? ''));
  }).length;
  const inStyle = count(style, /@import\b/gi) + [...style.matchAll(/url\(([^)]{0,200})/gi)].filter(([, address]) => !isInside(address!.trim().replace(/^["']/, '').trim())).length;
  const inScript = count(script, /(?<![\w$.])import\s{0,20}(?:\(|["'{*]|[\w$]{1,80}(?:\s{1,20}from\b|\s{0,20},))/g) + count(script, /\bimportScripts\(/g) + count(script, /url\(\s{0,20}["']?(?:https?:)?\/\//gi) + count(script, WRITTEN_LINK);
  return inTags + inStyle + inScript;
}

function leavesPage({ tags, script }: Parts): number {
  const links = tags.filter(({ name, attributes }) => (name === 'a' || name === 'area') && attributes.has('href') && !/^(?:#|data:|blob:|javascript:)/i.test(attributes.get('href')!)).length;
  const named = count(script, /(?<![\w$.])(?:window|document|self|top|parent|globalThis)\.location(?:\.(?:href|assign|replace|reload))?\s{0,20}(?:=(?!=)|\()/g);
  const ownLocation = /\b(?:const|let|var)\s{1,20}location\b/.test(script);
  return links + named + count(script, /(?<![\w$.])(?:window|self|globalThis)\.open\(/g) + (ownLocation ? 0 : count(script, /(?<![\w$.])location\.(?:href\s{0,20}=(?!=)|(?:assign|replace|reload)\()/g));
}

/** How often each content rule is broken. */
function countProblems(page: Parts): Partial<Record<AppRule, number>> {
  const { tags, script } = page;
  return {
    outside_file: outsideFiles(page),
    embedded_page: tags.filter(({ name, attributes }) => EMBEDDING.has(name) || (name === 'meta' && attributes.get('http-equiv')?.toLowerCase() === 'refresh')).length + count(script, WRITTEN_PAGE),
    network: globalCalls(script, 'fetch') + count(script, /\b(?:XMLHttpRequest|WebSocket|EventSource|RTCPeerConnection|sendBeacon)\b/g),
    leaves_page: leavesPage(page),
    browser_storage: count(script, /\b(?:localStorage|sessionStorage|indexedDB)\b|\bdocument\.cookie\b/g),
    builds_code: globalCalls(script, 'eval') + count(script, /\bnew\s{1,20}Function\(/g) + count(script, /\bset(?:Timeout|Interval)\(\s{0,20}["'`]/g),
    form_or_dialog: tags.filter(({ name }) => name === 'form').length + count(script, WRITTEN_FORM) + ['alert', 'confirm', 'prompt'].reduce((total, name) => total + globalCalls(script, name), 0),
  };
}

/**
 * Check that an app file is one complete page that needs nothing from outside.
 *
 * @param html The file exactly as the AI sent it.
 * @returns Whether it passed, and each broken rule with its count, in `APP_RULES` order.
 * @example checkAppHtml('<!doctype html><p>Hello</p>') // { ok: true, problems: [] }
 */
export function checkAppHtml(html: string): AppCheckResult {
  if (utf8ByteLength(html) > MAX_APP_HTML_BYTES) return { ok: false, problems: [{ rule: 'too_large', count: 1 }] };
  const doctype = APP_DOCTYPE.exec(html);
  const isPage = doctype !== null && html.slice(doctype[0].length).trim() !== '';
  const counts: Partial<Record<AppRule, number>> = { ...(isPage ? {} : { not_a_page: 1 }), ...countProblems(readPage(html)) };
  const problems = APP_RULES.flatMap((rule) => (counts[rule] ? [{ rule, count: counts[rule] }] : []));
  return { ok: problems.length === 0, problems };
}
