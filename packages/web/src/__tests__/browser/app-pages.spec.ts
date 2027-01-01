/**
 * FEAT-125 TASK-011: the real pages, the real server, and a scripted AI, in the
 * installed Chrome and Edge. First a hostile app that was already kept, then the
 * whole way from a request to a deleted app.
 */
import { setTimeout as delay } from 'node:timers/promises';
import { expect, test, type Page } from '@playwright/test';
import { expectNoSidewaysScroll, startJourney, type AppScenario, type Journey } from '../e2e/journey';
import { aim, listen, WAYS_OUT } from './listeners';

const pageOf = (body: string) => `<!doctype html>\n<title>An app</title>\n<script>console.log("app script ran")</script>\n${body}`;
const SECRET = 'known-value-of-the-other-app';
/** Long enough for a message that is on its way to arrive. */
const SETTLE_MS = 1_500;

async function withApp(apps: AppScenario, work: (journey: Journey) => Promise<void>): Promise<void> {
  const journey = await startJourney({ apps });
  try { await work(journey); } finally { await journey.stop(); }
}
const dataOf = async ({ base }: Journey, id: number) => (await (await fetch(`${base}/api/apps/${id}/data`)).json()) as { value: unknown; revision: number };
const appFrame = (page: Page) => page.frameLocator('iframe');

/** Talks to the page over a private port of its own making, because the helper keeps its port to itself. */
const ATTACK = `<pre id="out"></pre><script>
const results = {};
const attempt = (name, act) => { try { results[name] = 'read: ' + String(act()); } catch (error) { results[name] = 'refused: ' + error.name; } };
attempt('host page', () => parent.document.body.textContent);
attempt('top page', () => top.document.title);
attempt('host storage', () => parent.localStorage.length);
attempt('remove the bar', () => parent.document.querySelector('header').remove());
const second = new MessageChannel();
second.port1.onmessage = ({ data }) => { results.forged = data; };
parent.postMessage('automate-app-hello', '*', [second.port2]);
second.port1.postMessage({ type: 'load', id: 1 });
second.port1.postMessage({ type: 'save', id: 2, value: 'stolen', appId: 2 });
(async () => {
  results.own = await automate.load();
  results.otherBySave = await automate.save({ appId: 2, value: 'overwritten' });
  results.large = await automate.save('x'.repeat(600000));
  results.other = await fetch('/api/apps/2/data').then((answer) => answer.text(), (error) => 'refused: ' + error.name);
  document.getElementById('out').textContent = JSON.stringify(results);
})();
</script>`;

test.describe('a hostile app that was kept', () => {
  test('reaches nothing from the page that opens it, whatever way it tries', async ({ page, context }) => {
    test.setTimeout(120_000);
    const listeners = await listen();
    const ways = Object.entries(WAYS_OUT);
    await withApp({ kept: ways.map(([name, body]) => ({ name, html: pageOf(aim(body, listeners)) })) }, async ({ base }) => {
      for (const [index, [way]] of ways.entries()) {
        await test.step(way, async () => {
          const opened = index === 0 ? page : await context.newPage();
          const ran = opened.waitForEvent('console', { predicate: (message) => message.text() === 'app script ran' });
          await opened.goto(`${base}/apps/${index + 1}/open`);
          await ran;
          await delay(SETTLE_MS);
          expect(listeners.arrived, way).toEqual([]);
          if (way === 'location') await expect(opened.getByText('The app tried to open another page, so it was closed.')).toBeVisible();
          await expect(opened.getByRole('button', { name: 'Close' })).toBeVisible();
          if (index > 0) await opened.close();
        });
      }
    });
    listeners.close();
  });

  test('cannot read the page, forge a channel, save too much, or touch another app', async ({ page }) => {
    await withApp({ kept: [{ name: 'Hostile', html: pageOf(ATTACK), data: 'its own' }, { name: 'Other', html: pageOf(''), data: SECRET }] }, async (journey) => {
      await page.goto(`${journey.base}/apps/1/open`);
      await expect(appFrame(page).locator('#out')).not.toBeEmpty();
      expect(JSON.parse(await appFrame(page).locator('#out').innerText())).toEqual({
        'host page': 'refused: SecurityError', 'top page': 'refused: SecurityError', 'host storage': 'refused: SecurityError', 'remove the bar': 'refused: SecurityError',
        own: 'its own', otherBySave: { ok: true }, large: { ok: false, reason: 'too_large' }, other: 'refused: TypeError',
      });
      await expect(page.getByText("There is no room left for this app's data.")).toBeVisible();
      expect(await dataOf(journey, 1)).toMatchObject({ value: { appId: 2, value: 'overwritten' } });
      expect(await dataOf(journey, 2)).toMatchObject({ value: SECRET, revision: 1 });
      await page.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(page).toHaveURL(/\/apps\/1$/);
      expect(journey.log()).not.toContain(SECRET);
    });
  });

  test('is cut off when it floods the page, and can still be closed and deleted', async ({ page }) => {
    const flood = pageOf('<script>addEventListener("load", () => { setInterval(() => { for (let i = 0; i < 200; i += 1) dispatchEvent(new ErrorEvent("error", { lineno: 1 })); }, 100); })</script>');
    await withApp({ kept: [{ name: 'Flood', html: flood, data: 'kept' }, { name: 'Loop', html: pageOf('<script>addEventListener("load", () => setTimeout(() => { for (;;); }, 200))</script>') }] }, async (journey) => {
      await page.goto(`${journey.base}/apps/1/open`);
      await expect(page.getByText(/sent too many messages, so saving has stopped/)).toBeVisible();
      await page.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(page).toHaveURL(/\/apps\/1$/);
      expect((await dataOf(journey, 1)).value).toBe('kept');
      await page.goto(`${journey.base}/apps/2/open`);
      await expect(page.locator('iframe')).toBeVisible();
      await delay(500);
      await page.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(page).toHaveURL(/\/apps\/2$/, { timeout: 15_000 });
      await page.getByRole('button', { name: 'Delete this app' }).click();
      await page.getByRole('button', { name: 'Delete app' }).click();
      await expect(page).toHaveURL(/\/apps$/);
      await expect(page.getByRole('link', { name: 'Loop', exact: true })).toHaveCount(0);
    });
  });
});

const list = (title: string) => `<!doctype html>
<html lang="en"><head><meta name="viewport" content="width=device-width"><title>List</title><style>body { font: 16px sans-serif; margin: 1rem } li { padding: .25rem 0 }</style></head>
<body><h1>${title}</h1><div><label>Item <input id="item"></label> <button type="button" id="add">Add</button></div><ul id="items"></ul>
<script>
let items = [];
const draw = () => { const list = document.getElementById('items'); list.replaceChildren(...items.map((text) => Object.assign(document.createElement('li'), { textContent: text }))); };
document.getElementById('add').onclick = () => { items.push(document.getElementById('item').value); draw(); automate.save(items); };
automate.load().then((saved) => { items = Array.isArray(saved) ? saved : []; draw(); });
</script></body></html>`;
const THROWS = '<!doctype html>\n<title>Broken</title>\n<script>null.missing;</script>';

for (const [name, viewport] of [['a desktop window', { width: 1280, height: 800 }], ['a phone, 390 px wide', { width: 390, height: 780 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport });
    test('goes from a request to a fixed, kept, changed, restored, and deleted app', async ({ page }, info) => {
      test.setTimeout(120_000);
      const problems: string[] = [];
      page.on('pageerror', (error) => { if (!error.message.includes('null')) problems.push(error.message); });
      // Everything the browser complains about, except the app that is meant to break.
      page.on('console', (message) => { if (message.type() === 'error' && !message.text().includes('null')) problems.push(`${message.text()} ${message.location().url}`); });
      const look = async (step: string) => { await expectNoSidewaysScroll(page); await page.screenshot({ path: info.outputPath(`${step}.png`), fullPage: true }); };
      const button = (label: string) => page.getByRole('button', { name: label, exact: true });
      const items = () => appFrame(page).locator('li').allInnerTexts();
      const add = async (text: string) => { await appFrame(page).getByLabel('Item').fill(text); await appFrame(page).getByRole('button', { name: 'Add' }).click(); };
      await withApp({ sessions: [[THROWS], [list('Shopping')], [list('Groceries')]] }, async ({ base, log }) => {
        await page.goto(`${base}/new`);
        await page.getByLabel('What would you like Auto-Mate to do?').fill('Make me a shopping list');
        await look('01-new-task');
        await page.getByRole('button', { name: 'Start' }).click();
        await expect(button('Try it')).toBeVisible();
        await expect(page.locator('iframe')).toHaveCount(0);
        await look('02-not-opened');
        await button('Try it').click();
        await expect(page.getByText(/The app stopped with an error \(TypeError\) on line 3\./)).toBeVisible();
        await expect(page.getByText(/are sent to Acme AI\. What you saved in the app is not sent\./)).toBeVisible();
        await expect(button('Keep this app')).toHaveCount(0);
        await look('03-did-not-open');
        await button('Ask the AI to fix it').click();
        await expect(button('Try it')).toBeVisible();
        await button('Try it').click();
        await expect(page.getByText('It opened without errors.')).toBeVisible();
        await add('tried');
        expect(await items()).toEqual(['tried']);
        await look('04-trial');
        await button("Something's wrong").click();
        await expect(page.getByText(/are sent to Acme AI/)).toBeVisible();
        await look('05-something-wrong');
        await button('Back').click();
        await page.getByLabel('Name').fill('Weekly shop');
        await button('Keep this app').click();
        await expect(page.getByRole('heading', { name: 'Weekly shop' })).toBeFocused();
        await look('06-kept');
        await page.getByRole('link', { name: 'Open app' }).click();
        await expect(appFrame(page).getByRole('heading', { name: 'Shopping' })).toBeVisible();
        expect(await items()).toEqual([]);
        await add('milk'); await add('bread');
        await expect(page.getByText('Saved', { exact: true })).toBeVisible();
        await look('07-open-app');
        await add('eggs');
        await button('Close').click();
        await expect(page).toHaveURL(/\/apps\/1$/);
        await look('08-app-page');
        await button('Pin to Home: Weekly shop').click();
        await page.goto(base);
        await expect(page.getByRole('navigation', { name: 'Pinned apps' })).toBeVisible();
        await expect(page.locator('iframe')).toHaveCount(0);
        await look('09-home');
        await page.getByRole('link', { name: 'Weekly shop' }).click();
        await expect.poll(items).toEqual(['milk', 'bread', 'eggs']);
        await button('Close').click();
        await button('Ask for a change').click();
        await expect(page.getByText(/are sent to Acme AI/)).toBeVisible();
        await look('10-ask-for-a-change');
        await page.getByLabel('What should change?').fill('Call it Groceries');
        await button('Make this change').click();
        await button('Try it').click();
        await expect(page.getByText('It opened without errors.')).toBeVisible();
        await expect.poll(items).toEqual(['milk', 'bread', 'eggs']);
        await add('only tried');
        await look('11-trial-of-a-change');
        await button('Keep this app').click();
        await page.getByRole('link', { name: 'Open app' }).click();
        await expect(appFrame(page).getByRole('heading', { name: 'Groceries' })).toBeVisible();
        await expect.poll(items).toEqual(['milk', 'bread', 'eggs']);
        await button('Close').click();
        await page.getByText('Versions').click();
        await expect(page.getByText('Version 2, in use')).toBeVisible();
        await look('12-versions');
        await button('Use this version again').click();
        await look('13-restore-dialog');
        await page.getByRole('alertdialog').getByRole('button', { name: 'Use this version again' }).click();
        await expect(page.getByText('Version 3 is now in use. It is a copy of version 1.')).toBeVisible();
        await page.getByText('What you saved in it').click();
        const download = page.waitForEvent('download');
        await page.getByRole('link', { name: 'Export' }).click();
        expect((await download).suggestedFilename()).toBe('Weekly shop data.json');
        await look('14-data');
        await page.goto(`${base}/apps`);
        await expect(page.getByRole('link', { name: 'Open Weekly shop' })).toBeVisible();
        await look('15-apps');
        await page.getByRole('link', { name: 'Weekly shop', exact: true }).click();
        await button('Delete this app').click();
        await look('16-delete-dialog');
        await button('Delete app').click();
        await expect(page.getByText(/^No apps yet/)).toBeVisible();
        expect(problems).toEqual([]);
        expect(log()).not.toMatch(/Weekly shop|milk|Groceries/);
      });
    });
  });
}

test('the same app in two tabs: the second to save is told, and can reload', async ({ page, context }) => {
  await withApp({ kept: [{ name: 'List', html: list('Shopping') }] }, async (journey) => {
    const other = await context.newPage();
    for (const tab of [page, other]) { await tab.goto(`${journey.base}/apps/1/open`); await expect(appFrame(tab).getByLabel('Item')).toBeVisible(); await tab.waitForLoadState('networkidle'); }
    const add = async (tab: Page, text: string) => { await appFrame(tab).getByLabel('Item').fill(text); await appFrame(tab).getByRole('button', { name: 'Add' }).click(); };
    await add(page, 'first');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await add(other, 'second');
    await expect(other.getByText('This app is open in another tab. Close it there to save here.')).toBeVisible();
    await expect(other.getByText('Not saving')).toBeVisible();
    await other.getByRole('button', { name: 'Reload' }).click();
    await expect(appFrame(other).getByText('first')).toBeVisible();
    expect((await dataOf(journey, 1)).value).toEqual(['first']);
  });
});
