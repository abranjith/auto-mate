/** Key journey: first start, connect through Pi, finish the sample task, open its result (FEAT-116). */
import { expect, type Page } from '@playwright/test';
import { test } from './journey';

const REFUSED_KEY = 'journey-refused-key-0123456789';
const WORKING_KEY = 'journey-working-key-0123456789';

/** Nothing may make the page scroll sideways. */
async function expectNoSidewaysScroll(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}
const heading = (page: Page, name: string | RegExp) => page.getByRole('heading', { name });

for (const [name, viewport] of [['a desktop window', { width: 1280, height: 800 }], ['a phone, 375 px wide', { width: 375, height: 740 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport });
    test('goes from the first start to the result of the sample', async ({ page, journey }) => {
      const addresses: string[] = [];
      page.on('request', (request) => addresses.push(request.url()));

      await page.goto(journey.base);
      await expect(page).toHaveURL(/\/setup$/);
      await expect(page.getByText('Step 1 of 3')).toBeVisible();
      await expectNoSidewaysScroll(page);

      await page.getByRole('radio', { name: 'Acme AI' }).check();
      await page.getByLabel('Key', { exact: true }).fill(REFUSED_KEY);
      await page.getByRole('button', { name: 'Connect', exact: true }).click();
      await expect(page.getByRole('alert')).toContainText('Acme AI did not accept the request. The key was not saved.');
      await expectNoSidewaysScroll(page);

      await page.getByLabel('Enter the key again').fill(WORKING_KEY);
      await page.keyboard.press('Enter');
      await expect(heading(page, 'What is sent to Acme AI')).toBeFocused();
      await expectNoSidewaysScroll(page);
      await page.getByRole('button', { name: 'Got it' }).click();

      await expect(heading(page, 'Try a sample')).toBeFocused();
      await expectNoSidewaysScroll(page);
      await page.getByRole('button', { name: 'Try this sample' }).click();
      await expect(heading(page, 'New task')).toBeVisible();
      await expect(page.getByLabel('What would you like Auto-Mate to do?')).toHaveValue(/pothole reports/);
      await page.getByRole('button', { name: 'Continue' }).click();

      await expect(heading(page, 'Review what will leave this machine')).toBeVisible();
      await expectNoSidewaysScroll(page);
      await page.getByRole('button', { name: 'Approve and start' }).click();
      await page.getByRole('button', { name: 'Run it' }).click();
      await page.getByRole('button', { name: 'Yes, this is what I wanted' }).click();

      await page.getByRole('listitem').filter({ hasText: 'Waiting more than six months' }).getByRole('button', { name: 'Show preview' }).click();
      await expect(page.getByText('R-108').first()).toBeVisible();
      await expectNoSidewaysScroll(page);

      await page.goto(`${journey.base}/setup`);
      await expect(heading(page, "You're ready")).toBeVisible();
      const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.documentElement.outerHTML]));
      for (const key of [REFUSED_KEY, WORKING_KEY]) for (const place of [stored, addresses.join(), journey.log()]) expect(place).not.toContain(key);
    });
  });
}

test.describe('a computer with a Pi sign-in', () => {
  test.use({ personal: ['acme'] });
  test('connects with one click', async ({ page, journey }) => {
    await page.goto(journey.base);
    await expect(heading(page, 'You already use Pi on this computer')).toBeVisible();
    await page.getByRole('button', { name: 'Use my Pi sign-in' }).click();
    await expect(heading(page, 'What is sent to Acme AI')).toBeFocused();
    await page.reload();
    await expect(page.getByText('Step 2 of 3')).toBeVisible();
  });
});
