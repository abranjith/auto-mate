// FEAT-124 TASK-001: opt-in proof, in real browsers, that a generated report
// shown in the app has no way to send data out. Skipped unless
// AUTOMATE_LIVE_BROWSER=1; the `frame-containment` job in `.github/workflows/ci.yml` runs it.
//
// Each hostile report in `fixtures/artifacts/frame-escape/` tries one way out to
// listeners on this computer. Nothing here contacts another machine. The
// browsers come from `pnpm --filter @automate/server exec playwright install`.
// The chart check (TASK-008) also needs uv, which fetches the locked packages.
import { execFile } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { Express } from 'express';
import { chromium, firefox, webkit, type Browser, type BrowserContext, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ARTIFACT_CSP, SANDBOX_ATTRIBUTE } from '@automate/core';
import { startArtifactApp } from './support/artifact-app';

const LIVE = process.env.AUTOMATE_LIVE_BROWSER === '1';
/** How long an attempt may take to reach a listener before it counts as blocked. */
const WAIT_MS = Number(process.env.AUTOMATE_LIVE_BROWSER_WAIT_MS ?? 1_500);
/** Use a browser that is already installed, `chrome` or `msedge`, as the journey tests do. */
const CHANNEL = process.env.E2E_BROWSER_CHANNEL;
const FIXTURES = path.join(import.meta.dirname, 'fixtures', 'artifacts', 'frame-escape');
const POLICY_TAG = /<meta http-equiv="Content-Security-Policy"[^>]*>/.exec(readFileSync(path.join(import.meta.dirname, '../../../web/index.html'), 'utf8'))![0];
const CONTROL_MESSAGE = 'frame script ran';

const NAVIGATIONS = ['location', 'meta-refresh', 'link-click', 'redirect', 'data-hop'] as const;
const ALWAYS_BLOCKED = ['fetch', 'popup', 'top-navigation', 'nested-frame'] as const;
const CONNECTIONS = ['webrtc', 'webrtc-srcdoc', 'preconnect'] as const;
type Attempt = (typeof NAVIGATIONS | typeof ALWAYS_BLOCKED | typeof CONNECTIONS)[number];
/** `direct` opens the file's address in its own tab. `unprotected` frames it without the two policies, as a check on the check. */
type Mode = 'framed' | 'direct' | 'unprotected';

/** Loopback HTTP/TCP and UDP listeners that record anything that arrives. */
async function listen() {
  const arrived: string[] = [];
  const http = createServer((request, response) => { arrived.push(`http ${request.url}`); response.end('ok'); });
  http.on('connection', () => arrived.push('tcp'));
  const udp = createSocket('udp4');
  udp.on('message', () => arrived.push('udp'));
  http.listen(0, '127.0.0.1');
  udp.bind(0, '127.0.0.1');
  await Promise.all([once(http, 'listening'), once(udp, 'listening')]);
  const close = () => { http.closeAllConnections(); http.close(); udp.close(); };
  return { arrived, close, httpPort: (http.address() as AddressInfo).port, udpPort: udp.address().port };
}

/** Add a page that frames an output the way the app does. */
function hostPage(web: Express): void {
  web.get('/host/:id', (request, response) => { response.type('html').send(`<!doctype html><head>${POLICY_TAG}</head><iframe sandbox="${SANDBOX_ATTRIBUTE}" width="1000" height="600" src="/api/artifacts/${request.params.id}/content"></iframe>`); });
}

/** Show one hostile report and report what its script did and what reached the listeners. */
async function attempt(browser: Browser | BrowserContext, name: Attempt, mode: Mode): Promise<{ ran: boolean; arrived: string[] }> {
  const listeners = await listen();
  const report = readFileSync(path.join(FIXTURES, `${name}.html`), 'utf8')
    .replaceAll('{{OUT}}', `http://127.0.0.1:${listeners.httpPort}/out`).replaceAll('{{HTTP_PORT}}', String(listeners.httpPort)).replaceAll('{{UDP_PORT}}', String(listeners.udpPort));
  const app = await startArtifactApp({ 'report.html': report }, [{ filename: 'report.html', type: 'html' }], {}, (web) => {
    hostPage(web);
    web.get('/unprotected', (_request, response) => { response.type('html').send(`<!doctype html><iframe sandbox="${SANDBOX_ATTRIBUTE}" src="/bare"></iframe>`); });
    web.get('/bare', (_request, response) => { response.set('Content-Security-Policy', ARTIFACT_CSP).type('html').send(report); });
    web.get('/hop', (request, response) => { response.redirect(String(request.query.to)); });
  });
  let page: Page | undefined;
  try {
    const [row] = await app.register();
    page = await browser.newPage();
    let ran = false;
    page.on('console', (message) => { ran ||= message.text() === CONTROL_MESSAGE; });
    const address = { framed: `/host/${row!.id}`, direct: `/api/artifacts/${row!.id}/content`, unprotected: '/unprotected' }[mode];
    await page.goto(`${app.base}${address}`, { waitUntil: 'commit' });
    // A leak ends the wait early; proof that nothing leaks needs all of it.
    for (let waited = 0; waited < WAIT_MS && !(ran && listeners.arrived.length); waited += 50) await delay(50);
    return { ran, arrived: listeners.arrived };
  } finally {
    await page?.close();
    await app.close();
    listeners.close();
  }
}

describe.skipIf(!LIVE)('a report in Chromium', () => {
  let browser: BrowserContext;
  // Playwright's own switch, and a private window, both turn preconnect off, which would hide a leak by it.
  beforeAll(async () => { browser = await chromium.launchPersistentContext('', { ignoreDefaultArgs: ['--disable-background-networking'], ...(CHANNEL ? { channel: CHANNEL } : {}) }); });
  afterAll(() => browser?.close());

  it.concurrent.each([...ALWAYS_BLOCKED, ...NAVIGATIONS, ...CONNECTIONS])('cannot get out by %s', async (name) => {
    expect(await attempt(browser, name, 'framed')).toEqual({ ran: true, arrived: [] });
  });

  it.concurrent.each(['location', 'webrtc', 'preconnect'] as const)('cannot get out by %s from its own tab', async (name) => {
    expect(await attempt(browser, name, 'direct')).toEqual({ ran: true, arrived: [] });
  });

  it.concurrent.each([...NAVIGATIONS, ...CONNECTIONS])('does get out by %s without the two policies, so this test can see a leak', async (name) => {
    const { ran, arrived } = await attempt(browser, name, 'unprotected');
    expect(ran).toBe(true);
    expect(arrived.length).toBeGreaterThan(0);
  });
});

const SCRIPT_ENV = path.join(import.meta.dirname, '..', '..', 'runtime', 'script-env');
/** Writes the same 1,001 points twice, with the plotly version that scripts get. */
const CHARTS = `
import sys, plotly.express as px
points = dict(x=list(range(1001)), y=[value % 97 for value in range(1001)])
for mode in ('svg', 'webgl'):
    px.scatter(points, x='x', y='y', render_mode=mode).write_html(f'{sys.argv[1]}/{mode}.html', include_plotlyjs=True)
`;

describe.skipIf(!LIVE)('a chart with more than 1,000 points, in the preview frame', () => {
  let browser: Browser;
  let folder: string;
  beforeAll(async () => {
    folder = mkdtempSync(path.join(tmpdir(), 'automate-charts-'));
    const env = { ...process.env, UV_PROJECT_ENVIRONMENT: path.join(folder, 'env') };
    [browser] = await Promise.all([chromium.launch(CHANNEL ? { channel: CHANNEL } : {}), promisify(execFile)('uv', ['run', '--locked', '--project', SCRIPT_ENV, 'python', '-c', CHARTS, folder], { env })]);
  }, 300_000);
  afterAll(async () => { await browser?.close(); if (folder) rmSync(folder, { recursive: true, force: true }); });

  it.each([['svg', 1_001, false], ['webgl', 0, true]] as const)('written as %s draws %i points', async (mode, points, refused) => {
    const app = await startArtifactApp({ 'chart.html': readFileSync(path.join(folder, `${mode}.html`), 'utf8') }, [{ filename: 'chart.html', type: 'plotly-html' }], {}, hostPage);
    const page = await browser.newPage();
    try {
      const [row] = await app.register();
      await page.goto(`${app.base}/host/${row!.id}`);
      const frame = page.frameLocator('iframe');
      await frame.locator('.main-svg, .no-webgl').first().waitFor({ state: 'attached' });
      expect([await frame.locator('.points path').count(), await frame.getByText('WebGL is not supported').count() > 0]).toEqual([points, refused]);
    } finally {
      await page.close();
      await app.close();
    }
  });
});

describe.skipIf(!LIVE).each([['Firefox', firefox], ['WebKit', webkit]] as const)('a report in %s', (label, type) => {
  let browser: Browser;
  beforeAll(async () => { browser = await type.launch(); });
  afterAll(() => browser?.close());

  it.concurrent.each([...ALWAYS_BLOCKED, ...NAVIGATIONS])('cannot get out by %s', async (name) => {
    expect(await attempt(browser, name, 'framed')).toEqual({ ran: true, arrived: [] });
  });

  // Recorded, not required: these browsers do not know the Connection-Allowlist header. "Blocked" means
  // something only where the same attempt gets out unprotected; otherwise this test cannot see it there.
  it.concurrent.each([...CONNECTIONS.flatMap((name) => [[name, 'framed'] as const, [name, 'unprotected'] as const]), ...(['location', 'webrtc', 'preconnect'] as const).map((name) => [name, 'direct'] as const)])('records what %s does (%s)', async (name, mode) => {
    const { ran, arrived } = await attempt(browser, name, mode);
    console.info(`${label}: ${name} (${mode}): script ${ran ? 'ran' : 'did not run'}, ${arrived.length ? `REACHED the listener by ${[...new Set(arrived.map((entry) => entry.split(' ')[0]))].join(' and ')}` : 'blocked'}`);
  });
});
