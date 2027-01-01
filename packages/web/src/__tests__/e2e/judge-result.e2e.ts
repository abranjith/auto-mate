/** Key journey: attach a file, review what is sent, approve, judge the result, and download it (FEAT-117). */
import { readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { expectNoSidewaysScroll, test, type ScriptedResult } from './journey';

const ORDERS = ['order_id,region,amount', ...Array.from({ length: 12 }, (_, index) => `${1000 + index},${['North', 'South', 'East', 'West'][index % 4]},${10 + index}`)].join('\n') + '\n';
/** Nineteen new columns, so the table is far wider than a phone. */
const WEEKS = Array.from({ length: 19 }, (_, index) => `amount_in_week_${index + 1}`);
const RESULT: ScriptedResult = {
  filename: 'order_amounts_by_region_and_week_for_the_whole_first_half_of_the_year.csv', title: 'Amounts by region', reads: 'region',
  content: [['region', ...WEEKS], ...['North', 'South', 'East', 'West'].map((region, row) => [region, ...WEEKS.map((_, week) => row * 100 + week)])].map((row) => row.join(',')).join('\r\n') + '\r\n',
  notes: ['Added up the amounts for each region.'],
};

for (const [name, viewport] of [['a desktop window', { width: 1280, height: 800 }], ['a phone, 360 px wide', { width: 360, height: 740 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport, result: RESULT });
    test('goes from a file to a judged and downloaded result', async ({ page, journey }) => {
      const posts: string[] = [];
      page.on('request', (request) => { if (request.method() === 'POST') posts.push(new URL(request.url()).pathname); });
      const main = page.getByRole('main').first();

      await test.step('attach a file and see exactly what will be sent', async () => {
        await page.goto(journey.base);
        await page.getByRole('button', { name: 'Skip for now' }).click();
        await page.getByLabel(/Your CSV or Excel files/).setInputFiles({ name: 'orders.csv', mimeType: 'text/csv', buffer: Buffer.from(ORDERS) });
        await page.getByLabel('What would you like Auto-Mate to do?').fill('Add up the amounts by region and week.');
        await expectNoSidewaysScroll(page);
        const preview = page.waitForResponse((response) => response.url().includes('/disclosure/preview'));
        await page.getByRole('button', { name: 'Continue' }).click();
        const { text } = await (await preview).json() as { text: string };
        await page.getByText(/Show exactly what will be sent/).click();
        const sent = page.getByRole('region', { name: 'Exactly what will be sent' });
        expect(await sent.textContent()).toBe(text);
        await expect(sent).toContainText('amount');
        expect(posts).not.toContain('/api/tasks');
        await expectNoSidewaysScroll(page);
        await page.getByRole('button', { name: 'Approve and start' }).click();
      });

      await test.step('approve the run from four plain answers', async () => {
        const approval = page.getByRole('region', { name: 'Review before running' });
        for (const question of ['What it will read', 'What it will make', 'What it will use', 'What was assumed']) await expect(approval.getByRole('heading', { name: question })).toBeVisible();
        await expect(approval.getByText('Each row counts once, unless the whole row is repeated.')).toBeVisible();
        expect(await main.innerText()).not.toMatch(/\b[0-9a-f]{12,}\b/);
        await expectNoSidewaysScroll(page);
        await approval.getByRole('button', { name: 'Run it' }).click();
      });

      await test.step('judge the result by what was counted, above the question', async () => {
        const result = page.getByRole('region', { name: 'Result' });
        const change = result.getByText('12 rows in your file, 4 rows in this one.');
        await expect(change).toBeAttached();
        await expect(result.getByText('8 fewer than your file.')).toBeVisible();
        await expect(result.getByText('Added 19 columns:')).toBeVisible();
        await expect(result.getByText('2 columns not in this result: order_id, amount.')).toBeVisible();
        const question = result.getByRole('heading', { name: 'Did this do what you wanted?' });
        expect((await result.getByText('8 fewer than your file.').boundingBox())!.y).toBeLessThan((await question.boundingBox())!.y);
        await result.getByRole('link', { name: /^Open/ }).click();
        await expect(page.getByRole('region', { name: 'Table: Amounts by region' })).toContainText('amount_in_week_19');
        await expectNoSidewaysScroll(page);
        await page.getByRole('link', { name: 'Back to the result' }).click();
        await result.getByRole('button', { name: 'Yes, this is what I wanted' }).click();
        await expect(page.getByRole('status').filter({ hasText: 'Run 1 · Done' })).toBeVisible();
      });

      await test.step('download the file the script made, unchanged', async () => {
        const download = page.waitForEvent('download');
        await page.getByRole('link', { name: /^Download: order_amounts/ }).click();
        expect(await readFile(await (await download).path(), 'utf8')).toBe(RESULT.content);
        await expectNoSidewaysScroll(page);
      });
    });
  });
}
