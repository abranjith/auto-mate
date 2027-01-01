/** Key journey: save a task, run it with a new file and a changed setting, and get a new result without the AI (FEAT-121). */
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { expectNoSidewaysScroll, test } from './journey';

const csv = (...rows: readonly string[]) => ({ name: 'reports.csv', mimeType: 'text/csv', buffer: Buffer.from(`report_id,road,months_open\n${rows.join('\n')}\n`) });
const JUNE = csv('R-1,Elm Road,3', 'R-2,Oak Street,8', 'R-3,Mill Lane,20');
/** Four reports are older than 6 months, and two are older than 12. */
const JULY = { ...csv('R-10,Elm Road,2', 'R-11,Oak Street,7', 'R-12,Mill Lane,12', 'R-13,High Street,13', 'R-14,Park Road,40'), name: 'july.csv' };

/** Finish and accept one run through the API. @returns The task's id. */
async function acceptedTask(request: APIRequestContext, base: string): Promise<number> {
  const api = `${base}/api`, headers = { origin: base };
  const post = async <T>(url: string, data: unknown): Promise<T> => {
    const response = await request.post(`${api}${url}`, { headers, data });
    expect(response.ok(), `${url}: ${await response.text()}`).toBe(true);
    return await response.json() as T;
  };
  const get = async <T>(url: string): Promise<T> => await (await request.get(`${api}${url}`)).json() as T;
  const uploaded = await request.post(`${api}/uploads`, { headers, multipart: { file: JUNE } });
  const { upload } = await uploaded.json() as { upload: { id: number } };
  const { digest } = await get<{ digest: string }>(`/disclosure/preview?uploadIds=${upload.id}`);
  const consent = await post<{ id: number; payloadDigest: string }>('/disclosure/consents', { uploadIds: [upload.id], payloadDigest: digest, scopeDiagnostics: true });
  const { task, execution } = await post<{ task: { id: number }; execution: { id: number } }>('/tasks', { prompt: 'List the reports older than 6 months.', uploadIds: [upload.id], disclosureAck: { consentId: consent.id, payloadDigest: consent.payloadDigest } });
  const reaches = (status: string) => expect.poll(async () => (await get<{ status: string }>(`/executions/${execution.id}`)).status).toBe(status);
  await reaches('awaiting_approval');
  const { intentDigest } = await get<{ intentDigest: string }>(`/executions/${execution.id}/intent`);
  await post(`/executions/${execution.id}/approval`, { intentDigest, decision: 'approved', acknowledgedWarnings: true });
  await reaches('awaiting_review');
  await post(`/executions/${execution.id}/review`, { verdict: 'accepted' });
  return task.id;
}

const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });

for (const [name, viewport] of [['a desktop window', { width: 1280, height: 800 }], ['a phone, 390 px wide', { width: 390, height: 740 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport, setting: true });
    test('goes from an accepted run to a new result with a changed setting', async ({ page, journey }) => {
      const taskId = await acceptedTask(page.request, journey.base);
      const sessions = async () => await (await page.request.get(`${journey.base}/journey/ai-sessions`)).json() as number;
      const before = await sessions();
      expect(before).toBeGreaterThan(0);

      await test.step('save the task', async () => {
        await page.goto(`${journey.base}/tasks/${taskId}`);
        await page.getByRole('button', { name: 'Save this task' }).click();
        const dialog = page.getByRole('dialog', { name: 'Save this task' });
        await expect(dialog.getByRole('listitem').filter({ hasText: 'Older than — usually 6 months (1 to 60)' })).toBeVisible();
        await dialog.getByLabel('Name').fill('Old reports');
        await expectNoSidewaysScroll(page);
        await dialog.getByRole('button', { name: 'Save task' }).click();
        await expect(heading(page, 'Old reports')).toBeVisible();
        await expect(heading(page, 'What you can change')).toBeVisible();
        await expectNoSidewaysScroll(page);
      });

      await test.step('choose a new file and change the setting', async () => {
        await page.getByRole('link', { name: 'Run with another file' }).click();
        await expect(heading(page, 'Run with another file')).toBeVisible();
        await page.locator('input[type="file"]').setInputFiles(JULY);
        const months = page.getByRole('textbox', { name: 'Older than' });
        await expect(months).toHaveValue('6');
        await months.fill('0');
        await expect(page.getByRole('alert')).toHaveText('Older than must be a whole number from 1 to 60.');
        await expect(page.getByRole('button', { name: 'Start' })).toBeDisabled();
        await months.fill('12');
        await expect(page.getByRole('alert')).toHaveCount(0);
        await expectNoSidewaysScroll(page);
        await page.getByRole('button', { name: 'Start' }).click();
      });

      await test.step('see the changed setting before it runs', async () => {
        const approval = page.getByRole('region', { name: 'Review before running' });
        await expect(approval.getByRole('listitem').filter({ hasText: 'Older than: 12 months' })).toContainText('Usually 6 months');
        await expect(approval.getByText('The code was checked with the usual settings.')).toBeVisible();
        await expectNoSidewaysScroll(page);
        await approval.getByRole('button', { name: 'Run it' }).click();
      });

      await test.step('get the rows of the new file that are older than 12 months', async () => {
        const result = page.getByRole('region', { name: 'Result' });
        await result.getByRole('link', { name: /^Open/ }).click();
        const table = page.getByRole('region', { name: 'Table: Older reports' });
        await expect(table).toContainText('R-14');
        await expect(table).toContainText('R-13');
        for (const report of ['R-10', 'R-11', 'R-12', 'R-3']) await expect(table).not.toContainText(report);
        await expectNoSidewaysScroll(page);
        await page.getByRole('link', { name: 'Back to the result' }).click();
        await result.getByRole('button', { name: 'Yes, this is what I wanted' }).click();
        await expect(page.getByRole('status').filter({ hasText: 'Run 1 · Done' })).toBeVisible();
      });

      expect(await sessions()).toBe(before);
    });
  });
}
