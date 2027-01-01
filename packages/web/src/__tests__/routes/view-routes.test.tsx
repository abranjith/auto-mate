import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SANDBOX_ATTRIBUTE, describeArtifactSafety, type TablePage } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { HOSTILE, artifact } from '../components/artifacts/artifact-fixtures';
import { uploadResponse } from '../components/ingestion/upload-fixtures';
import { Failure, type Handler } from '../support/fake-api';
import { connectedState, renderApp } from '../support/render-app';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const TABLE: TablePage = { columns: ['region'], rows: [['North']], offset: 0, limit: 100, hasMore: false, scannedRows: 1, scannedRowsCapped: false, datesSortedAsText: false, truncatedCellCount: 0, sheet: null, otherSheets: [], formulaCellCount: null };
const open = (path: string, handlers: Record<string, Handler>) => renderApp(path, connectedState(), { strict: true, handlers });
const report = artifact({ id: 7, filename: 'report.html', type: 'plotly-html', renderMode: 'sandboxed_html', title: 'Sales chart' });

describe('/view/outputs/:artifactId', () => {
  it('shows the file\'s name, facts, download, and the way back to its run, on a wide page', async () => {
    const { container } = open('/view/outputs/1', { 'GET /artifacts/1': () => artifact(), 'GET /artifacts/1/rows': () => TABLE });
    expect(await screen.findByRole('heading', { level: 1, name: 'Totals' })).toBeTruthy();
    expect(screen.getByText('Table (CSV) · totals.csv · 2 KB')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to the result' }).getAttribute('href')).toBe('/tasks/3/runs/2');
    expect(screen.getByRole('link', { name: 'Download: totals.csv' }).getAttribute('href')).toBe('/api/artifacts/1/download');
    expect((await screen.findByRole('region', { name: 'Table: Totals' })).className).toBe(ds.tableScrollFull);
    expect(container.querySelector('main')!.className).toBe(ds.layoutWide);
  });

  it.each(['/view/outputs/7', '/view/outputs/7?previewConfirmed=true', '/view/outputs/7#previewConfirmed'])('asks before it shows a generated page reached by the address %s', async (path) => {
    const { container } = open(path, { 'GET /artifacts/7': () => report });
    const show = await screen.findByRole('button', { name: 'Show preview' });
    expect(container.querySelector('iframe')).toBeNull();
    await userEvent.click(show);
    const frame = container.querySelector('iframe')!;
    expect([frame.getAttribute('sandbox'), frame.getAttribute('src'), frame.className]).toEqual([SANDBOX_ATTRIBUTE, '/api/artifacts/7/content', ds.previewFrameFull]);
  });

  it('shows a generated page at once, under the safety sentences, when Open on its run led here', async () => {
    const { container, router } = open('/history', { 'GET /artifacts/7': () => report });
    await act(() => router.navigate({ to: '/view/outputs/$artifactId', params: { artifactId: '7' }, state: { previewConfirmed: true } }));
    await waitFor(() => expect(container.querySelector('iframe')).toBeTruthy());
    expect([...screen.getByRole('list', { name: 'About this preview' }).children].map((line) => line.textContent)).toEqual(describeArtifactSafety('sandboxed_html'));
  });

  it.each(HOSTILE)('shows a file named %s as plain text', async (name) => {
    const { container } = open('/view/outputs/1', { 'GET /artifacts/1': () => artifact({ title: name, filename: name, renderMode: 'download_only' }) });
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe(name);
    expect(container.querySelector('main :is(script, img, iframe)')).toBeNull();
  });

  it('says what the server says about a deleted file, and leads to History', async () => {
    open('/view/outputs/9', { 'GET /artifacts/9': () => new Failure(404, 'ARTIFACT_NOT_FOUND', 'There is no output with the number 9.') });
    expect((await screen.findByRole('alert')).textContent).toBe('There is no output with the number 9.');
    expect(screen.getByRole('link', { name: 'Go to History' }).getAttribute('href')).toBe('/history');
  });

  it.each(['/view/outputs/abc', '/view/outputs/0', '/view/outputs/-1', '/view/files/abc'])('asks the server for nothing at %s', async (path) => {
    const { api } = open(path, {});
    expect((await screen.findByRole('alert')).textContent).toBe('There is no file at this address.');
    expect(api.calls.filter((call) => /artifacts|uploads/.test(call.path))).toEqual([]);
  });
});

describe('/view/files/:uploadId', () => {
  const attached = (taskId: number | null) => { const response = uploadResponse(); return { ...response, upload: { ...response.upload, id: 5, taskId } }; };

  it('shows an attached file as a table, literally, with the way back to its task and no formula note', async () => {
    open('/view/files/5', { 'GET /uploads/5': () => attached(3), 'GET /uploads/5/rows': () => ({ ...TABLE, rows: [['=1+1']], scannedRowsCapped: true, scannedRows: 50_000 }) });
    expect(await screen.findByText('=1+1')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to the task' }).getAttribute('href')).toBe('/tasks/3');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(attached(3).upload.originalFilename);
    expect(screen.queryByText(/Excel will treat/)).toBeNull();
    expect(screen.getByText('Only the first 50,000 rows are shown here. Open the file on your computer to see the rest.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Download/ })).toBeNull();
  });

  it('has no way back for a file that belongs to no task yet, and sorts through its own route', async () => {
    const { api } = open('/view/files/5', { 'GET /uploads/5': () => attached(null), 'GET /uploads/5/rows': () => TABLE });
    await userEvent.click(await screen.findByRole('button', { name: 'region' }));
    await waitFor(() => expect(api.calls.at(-1)!.path).toBe('/uploads/5/rows?offset=0&sort=0&direction=asc&limit=100'));
    expect(screen.queryByRole('link', { name: 'Back to the task' })).toBeNull();
  });

  it('says when the file is gone from this computer', async () => {
    const message = 'This attached file is no longer on this computer, so it cannot be shown.';
    open('/view/files/5', { 'GET /uploads/5': () => attached(3), 'GET /uploads/5/rows': () => new Failure(410, 'UPLOAD_FILE_MISSING', message) });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(message));
  });
});
