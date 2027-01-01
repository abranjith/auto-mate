/**
 * FEAT-125 TASK-001: an app's frame has no way to send anything out, and its
 * private channel works. Runs in the installed Chrome and Edge. A browser belongs
 * in `APP_DATA_BROWSERS` only while every test here passes in it.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test as base, type BrowserContext, type Page } from '@playwright/test';
import { aim, listen, OPEN_WITHOUT_POLICIES, WAYS_OUT } from './listeners';

const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../server/src/__tests__/support/app-frame-server.ts');
/** How long to keep watching after the script ran and, where there is one, after the unprotected copy got out. */
const WAIT_MS = 1_500;

// Playwright's own switch, and a private window, both turn preconnect off, which would hide a leak by it.
const openBrowser = (channel: string | undefined, args: string[] = []): Promise<BrowserContext> => chromium.launchPersistentContext('', { ignoreDefaultArgs: ['--disable-background-networking'], args, ...(channel ? { channel } : {}) });

const test = base.extend<object, { frames: string; browserWindow: BrowserContext }>({
  frames: [async ({}, provide) => { // eslint-disable-line no-empty-pattern
    const child = spawn(process.execPath, ['--import', 'tsx', SERVER], { cwd: path.dirname(SERVER), stdio: ['pipe', 'pipe', 'inherit'] });
    const exited = new Promise((resolve) => child.once('exit', resolve));
    const address = await new Promise<string>((resolve, reject) => {
      child.stdout.on('data', (chunk: Buffer) => { const ready = /^APP_FRAME (.+)$/m.exec(chunk.toString()); if (ready) resolve((JSON.parse(ready[1]!) as { base: string }).base); });
      child.once('exit', () => reject(new Error('The frame server stopped.')));
    });
    await provide(address);
    child.stdin.end();
    await exited;
  }, { scope: 'worker' }],
  browserWindow: [async ({ channel }, provide) => { const context = await openBrowser(channel); await provide(context); await context.close(); }, { scope: 'worker' }],
});

/** Keep a page and give the address that frames it. */
async function hostFor(frames: string, html: string, bare = false): Promise<string> {
  const id = await (await fetch(`${frames}/files`, { method: 'POST', body: html })).json() as number;
  return `${frames}/host/${id}${bare ? '?bare=1' : ''}`;
}
const pageOf = (body: string) => `<!doctype html>\n<title>An app</title>\n<script>console.log("app script ran")</script>\n${body}`;

/** Open one hostile page, aimed at listeners of its own. */
async function open(window: BrowserContext, frames: string, way: string, bare: boolean) {
  const listeners = await listen();
  const page = await window.newPage();
  const state = { ran: false, arrived: listeners.arrived };
  page.on('console', (message) => { state.ran ||= message.text() === 'app script ran'; });
  await page.goto(await hostFor(frames, pageOf(aim(WAYS_OUT[way]!, listeners)), bare), { waitUntil: 'commit' });
  return { state, close: async () => { await page.close(); listeners.close(); } };
}

test.describe('a hostile app', () => {
  for (const way of Object.keys(WAYS_OUT)) {
    const leaks = (OPEN_WITHOUT_POLICIES as readonly string[]).includes(way);
    test(`cannot get out by ${way}${leaks ? ', which does work without the two policies' : ''}`, async ({ frames, browserWindow }) => {
      const protectedApp = await open(browserWindow, frames, way, false);
      // The unprotected copy shows that this test can see a leak, and how long one takes on this computer now.
      const bareApp = leaks ? await open(browserWindow, frames, way, true) : null;
      if (bareApp) await expect.poll(() => bareApp.state.arrived.length, { timeout: 30_000 }).toBeGreaterThan(0);
      await expect.poll(() => protectedApp.state.ran).toBe(true);
      await delay(WAIT_MS);
      expect(protectedApp.state.arrived).toEqual([]);
      await Promise.all([protectedApp.close(), bareApp?.close()]);
    });
  }

  test('cannot make the browser look up a name by dns-prefetch', async ({ frames, channel }) => {
    const folder = mkdtempSync(path.join(tmpdir(), 'automate-netlog-'));
    const log = path.join(folder, 'net.json');
    try {
      const window = await openBrowser(channel, [`--log-net-log=${log}`, '--net-log-capture-mode=Everything']);
      const page = await window.newPage();
      for (const [name, bare] of [['hidden-name', false], ['visible-name', true]] as const) {
        // The marker is written apart in the page, so that only a lookup can put the whole name in the log.
        const body = `<script>const l = document.createElement('link'); l.rel = 'dns-prefetch'; l.href = 'http://' + ['${name}', 'example', 'test'].join('.'); document.head.append(l)</script>`;
        await page.goto(await hostFor(frames, pageOf(body), bare));
        await delay(WAIT_MS);
      }
      await window.close();
      await expect.poll(() => existsSync(log)).toBe(true);
      const recorded = readFileSync(log, 'utf8');
      test.info().annotations.push({ type: 'dns-prefetch without the policies', description: recorded.includes('visible-name.example.test') ? 'looked up' : 'not looked up, so this browser shows no difference' });
      expect(recorded).toContain('/file/');
      expect(recorded).not.toContain('hidden-name.example.test');
    } finally { rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  });

  test('cannot read the page around it, or anything the browser keeps', async ({ frames, browserWindow }) => {
    const page = await browserWindow.newPage();
    const reads = ['parent.document.body.textContent', 'top.document.title', 'localStorage.length', 'sessionStorage.length', 'document.cookie', 'parent.stored'];
    await page.goto(await hostFor(frames, pageOf(`<pre></pre><script>document.querySelector('pre').textContent = JSON.stringify([${reads.map((read) => `(() => { try { return String(${read}) } catch (error) { return 'refused: ' + error.name } })()`).join(',')}])</script>`)));
    const results = JSON.parse(await page.frameLocator('iframe').locator('pre').innerText()) as string[];
    expect(results).toEqual(reads.map(() => 'refused: SecurityError'));
    await page.close();
  });
});

const HELPFUL = `<!DOCTYPE html>
<html lang="fr">
<head><title>Liste</title><style>html { color: rgb(1, 2, 3); }</style></head>
<body>
<p id="status"></p>
<img id="data" alt="" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='7' height='7'/%3E">
<img id="blob" alt="">
<script>
  document.getElementById('blob').src = URL.createObjectURL(new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'], { type: 'image/svg+xml' }));
  (async () => {
    const before = await automate.load();
    const results = await Promise.all([automate.save({ items: ['first'] }), automate.save({ items: ['newest'] })]);
    const unsendable = await automate.save(() => {});
    document.getElementById('status').textContent = JSON.stringify({ before, results, unsendable, after: await automate.load(), frozen: Object.isFrozen(automate), mode: document.compatMode, lang: document.documentElement.lang, head: document.title });
  })();
</script>
</body></html>`;

interface Heard { readonly type: string; readonly line?: number; readonly kind?: string; readonly errorName?: string; readonly directive?: string }
const heardIn = (page: Page) => page.evaluate(() => (window as unknown as { heard: Heard[] }).heard);

test.describe('a helpful app', () => {
  test('says hello once, loads, saves the newest value, and shows its pictures', async ({ frames, browserWindow }) => {
    const page = await browserWindow.newPage();
    await page.goto(await hostFor(frames, HELPFUL));
    const frame = page.frameLocator('iframe');
    await expect(frame.locator('#status')).not.toBeEmpty();
    expect(JSON.parse(await frame.locator('#status').innerText())).toEqual({ before: { items: ['kept'] }, results: [{ ok: true }, { ok: true }], unsendable: { ok: false, reason: 'failed' }, after: { items: ['newest'] }, frozen: true, mode: 'CSS1Compat', lang: 'fr', head: 'Liste' });
    expect(await page.evaluate(() => { const { hellos, loads } = window as unknown as { hellos: number; loads: number }; return { hellos, loads }; })).toEqual({ hellos: 1, loads: 1 });
    expect((await heardIn(page)).filter(({ type }) => type === 'save')).toHaveLength(1);
    expect(await frame.locator('#data').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(7);
    expect(await frame.locator('#blob').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(9);
    await page.close();
  });

  test('reports an error with its own line number, a refused request, and that it loaded', async ({ frames, browserWindow }) => {
    const page = await browserWindow.newPage();
    await page.goto(await hostFor(frames, '<!doctype html>\n<title>Broken</title>\n<script>\nnull.missing;\n</script>\n<script>Promise.reject(new RangeError("what the person typed"))</script>\n<script>fetch("http://127.0.0.1:9/").catch(() => {})</script>'));
    await expect.poll(async () => (await heardIn(page)).length).toBeGreaterThanOrEqual(4);
    const heard = await heardIn(page);
    expect(heard).toEqual(expect.arrayContaining([
      { type: 'problem', kind: 'error', errorName: 'TypeError', line: 4 },
      { type: 'problem', kind: 'rejection', errorName: 'RangeError' },
      expect.objectContaining({ type: 'problem', kind: 'blocked', directive: 'connect-src' }),
      { type: 'loaded' },
    ]));
    expect(JSON.stringify(heard)).not.toContain('what the person typed');
    await page.close();
  });

  test('names the brand and version that the list of browsers compares', async ({ frames, browserWindow }, info) => {
    const page = await browserWindow.newPage();
    await page.goto(await hostFor(frames, HELPFUL));
    const agent = await page.evaluate(() => navigator.userAgent);
    const brands = await page.evaluate(() => (navigator as unknown as { userAgentData?: { brands: { brand: string; version: string }[] } }).userAgentData?.brands);
    info.annotations.push({ type: 'tested browser', description: `${agent} ${JSON.stringify(brands)}` });
    expect(brands?.some(({ brand }) => brand === (info.project.name === 'Edge' ? 'Microsoft Edge' : 'Google Chrome'))).toBe(true);
    await page.close();
  });
});
