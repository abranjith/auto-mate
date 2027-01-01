import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { TaskInputs } from '../../../components/history/task-inputs';
import { fakeApi, renderWithClient } from '../../support/fake-api';
import { uploadResponse } from '../ingestion/upload-fixtures';

vi.mock('@tanstack/react-router', () => import('../../support/link-double'));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const file = (id: number, profileStatus: 'profiled' | 'failed') => { const response = uploadResponse(); return { ...response, upload: { ...response.upload, id, originalFilename: `file-${id}.csv`, profileStatus } }; };

describe('TaskInputs', () => {
  it('opens a file it could read, from a link outside the line that folds', async () => {
    fakeApi({ 'GET /tasks/3/uploads': () => ({ uploads: [file(5, 'profiled'), file(6, 'failed')] }) });
    renderWithClient(<TaskInputs taskId={3} />);
    const open = await screen.findByRole('link', { name: 'Open: file-5.csv' });
    expect([open.getAttribute('href'), open.closest('summary, details')]).toEqual(['/view/files/5', null]);
    expect(screen.getByText(/file-6\.csv/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Open: file-6.csv' })).toBeNull();
  });

  it('shows nothing for a task without files', async () => {
    const { calls } = fakeApi({ 'GET /tasks/3/uploads': () => ({ uploads: [] }) });
    const { container } = renderWithClient(<TaskInputs taskId={3} />);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(container.textContent).toBe('');
  });
});
