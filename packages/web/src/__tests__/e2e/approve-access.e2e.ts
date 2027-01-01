/** Key journey: see what the code will use before it runs, and get past code that was refused (FEAT-123). */
import { expect, type Page } from '@playwright/test';
import { expectNoSidewaysScroll, test } from './journey';

const FILE = { name: 'reports.csv', mimeType: 'text/csv', buffer: Buffer.from('report_id,road,days_waiting\nR-1,Elm Road,3\nR-2,Oak Street,8\nR-3,Mill Lane,20\n') };
const REQUEST = 'Clean up the reports and add the exchange rate.';

/** Attach the file, ask, and approve what is sent. */
async function startTask(page: Page, base: string): Promise<void> {
  await page.goto(base);
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.getByLabel(/Your CSV or Excel files/).setInputFiles(FILE);
  await page.getByLabel('What would you like Auto-Mate to do?').fill(REQUEST);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Approve and start' }).click();
}

for (const [name, viewport] of [['a desktop window', { width: 1280, height: 800 }], ['a phone, 320 px wide', { width: 320, height: 640 }]] as const) {
  test.describe(`${name}, code that uses a site and a folder`, () => {
    test.use({ viewport, access: 'site-and-folder' });
    test('shows both before the run, and runs after one click', async ({ page, journey }) => {
      await startTask(page, journey.base);
      const approval = page.getByRole('region', { name: 'Review before running' });
      await expect(approval.getByRole('heading', { name: 'What it will use' })).toBeVisible();
      await expect(approval.getByRole('listitem').filter({ hasText: 'api.example.com' })).toContainText('gets information. This site could receive data from your files.');
      await expect(approval.getByRole('listitem').filter({ hasText: 'Downloads in your home folder' })).toContainText('changes files. These are your real files, not copies.');
      await expect(approval.getByText('Gets the exchange rate for each report.')).toBeVisible();
      await expect(approval.getByRole('button', { name: 'Ask for another way' })).toBeVisible();
      await expectNoSidewaysScroll(page);
      await approval.getByRole('button', { name: 'Run it' }).click();
      await expect(page.getByRole('button', { name: 'Yes, this is what I wanted' })).toBeVisible();
    });
  });

  test.describe(`${name}, code that hides an address`, () => {
    test.use({ viewport, access: 'hidden-then-fixed' });
    test('explains the refusal, and another model finishes without the request being typed again', async ({ page, journey }) => {
      await startTask(page, journey.base);
      await expect(page.getByText("The AI couldn't write code that passes Auto-Mate's checks.").first()).toBeVisible();
      await expect(page.getByRole('button', { name: 'Run it' })).toHaveCount(0);
      await page.getByRole('button', { name: /^main\.py, line \d+$/ }).first().click();
      await expect(page.getByText('requests.post(open("address.txt").read()').first()).toBeVisible();
      await expectNoSidewaysScroll(page);

      await page.getByRole('button', { name: 'Ask for another way' }).click();
      await expect(page.getByLabel('Your guidance (optional)')).not.toHaveValue('');
      await page.getByRole('button', { name: 'Try another AI model' }).click();
      const models = page.getByRole('group', { name: 'Another AI model' });
      await models.getByLabel('AI model').selectOption({ label: 'Acme Large' });
      await expectNoSidewaysScroll(page);
      await models.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.getByText('Auto-Mate now uses Acme Large.')).toBeVisible();
      await page.getByRole('button', { name: 'Try again' }).click();
      // A different model is a new recipient, so the person approves what it is sent.
      await page.getByRole('button', { name: 'Approve and start' }).click();
      await page.getByRole('button', { name: 'Run it' }).click();
      await expect(page.getByRole('button', { name: 'Yes, this is what I wanted' })).toBeVisible();
      await expect(page.getByText(REQUEST).first()).toBeAttached();
    });
  });
}
