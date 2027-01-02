/** Key journey: the AI asks for a library, the person allows it once, and the next task does not ask (FEAT-123). */
import { expect, type Page } from '@playwright/test';
import { expectNoSidewaysScroll, test } from './journey';

const FILE = { name: 'shares.csv', mimeType: 'text/csv', buffer: Buffer.from('report_id,road,days_waiting\nR-1,Elm Road,3\nR-2,Oak Street,8\nR-3,Mill Lane,20\n') };

async function startTask(page: Page): Promise<void> {
  await page.getByLabel(/Your CSV or Excel files/).setInputFiles(FILE);
  await page.getByLabel('What would you like Auto-Mate to do?').fill('Add the latest share price to each row.');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Approve and start' }).click();
}

for (const [name, viewport] of [['a desktop window', { width: 1280, height: 800 }], ['a phone, 320 px wide', { width: 320, height: 640 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport, library: true });
    test('asks once, names the library at approval, and asks nothing the next time', async ({ page, journey }) => {
      await page.goto(journey.base);
      await page.getByRole('button', { name: 'Skip for now' }).click();
      await startTask(page);
      const question = page.getByRole('region', { name: 'A question for you' });
      await expect(question.getByRole('group', { name: /The AI wants to add yfinance/ })).toBeVisible();
      await expect(question.getByText('4 other libraries come with it.')).toBeVisible();
      await expectNoSidewaysScroll(page);
      await question.getByRole('button', { name: 'Add it', exact: true }).click();

      const approval = page.getByRole('region', { name: 'Review before running' });
      await expect(approval.getByRole('listitem').filter({ hasText: 'yfinance 1.9.0' })).toContainText("Auto-Mate can't see which sites or files it uses by itself.");
      await expectNoSidewaysScroll(page);
      await approval.getByRole('button', { name: 'Run it' }).click();
      await page.getByRole('button', { name: 'Yes, this is what I wanted' }).click();

      await page.goto(`${journey.base}/new`);
      await startTask(page);
      await expect(approval.getByRole('listitem').filter({ hasText: 'yfinance 1.9.0' })).toBeVisible();
      await expect(page.getByText('You chose to add it.')).toHaveCount(0);

      await page.goto(`${journey.base}/settings`);
      await expect(page.getByRole('button', { name: 'Remove yfinance' })).toBeVisible();
      await expectNoSidewaysScroll(page);
    });
  });
}
