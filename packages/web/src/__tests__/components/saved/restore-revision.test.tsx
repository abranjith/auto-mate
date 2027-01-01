// FEAT-121 TASK-002: using an earlier revision again.
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AutoMateError, ERROR_CODES, TemplateChangedError } from '@automate/core';
import { RevisionList } from '../../../components/saved/restore-revision';

const mock = vi.hoisted(() => ({ restore: vi.fn(), execution: vi.fn() }));
vi.mock('../../../api/template-queries', () => ({ restoreRevision: mock.restore, getTemplateRevision: vi.fn() }));
vi.mock('../../../api/task-queries', () => ({ getExecution: mock.execution }));
vi.mock('@tanstack/react-router', () => ({ Link: ({ children, params }: { children: ReactNode; params: Record<string, string> }) => <a href={`/tasks/${params.taskId}/runs/${params.executionId}`}>{children}</a> }));

const at = '2026-09-26T00:00:00.000Z';
const revision = (number: number, extra: object = {}) => ({ id: number * 10, number, createdAt: at, sourceExecutionId: null as number | null, restoredFromRevisionNumber: null as number | null, note: null as string | null, ...extra });
const list = [revision(3, { restoredFromRevisionNumber: 1 }), revision(2, { note: '<b>note</b>' }), revision(1, { sourceExecutionId: 9 })];

function mount(revisions = list) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  for (const key of [['template', 7], ['compatibility', 7, '1']]) client.setQueryData(key, {});
  const view = (rows: typeof list) => <QueryClientProvider client={client}><RevisionList templateId={7} revisions={rows} /></QueryClientProvider>;
  const rendered = render(view(revisions));
  return { client, user: userEvent.setup(), show: (rows: typeof list) => rendered.rerender(view(rows)), container: rendered.container };
}
const row = (number: number) => screen.getByText(new RegExp(`^Revision ${number}`)).closest('li')!;
const open = (user: ReturnType<typeof userEvent.setup>, number: number) => user.click(within(row(number)).getByRole('button', { name: 'Use this revision again' }));
const confirm = () => within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Use this revision again' });

beforeEach(() => { mock.restore.mockReset().mockResolvedValue({ currentRevision: { number: 4 } }); mock.execution.mockReset().mockResolvedValue({ taskId: 5 }); });
afterEach(cleanup);

describe('RevisionList', () => {
  it('says which revision is in use and where each came from, without showing an id', async () => {
    const { container } = mount();
    expect(within(row(3)).queryByRole('button')).toBeNull();
    expect(row(3).textContent).toContain('Revision 3, in use');
    expect(row(3).textContent).toContain('Restored from revision 1');
    expect(row(2).textContent).toContain('From a task since deleted');
    expect(row(2).textContent).toContain('<b>note</b>');
    expect((await within(row(1)).findByRole('link', { name: 'See the run it came from' })).getAttribute('href')).toBe('/tasks/5/runs/9');
    expect(container.textContent).not.toMatch(/run 9/i);
  });

  it('asks first, starts on the button that changes nothing, and sends one request for a double click', async () => {
    const { user, client } = mount();
    await open(user, 1);
    expect(screen.getByRole('alertdialog', { name: 'Use revision 1 again?' }).textContent).toMatch(/A copy of revision 1 becomes the newest revision.*Nothing is removed\./);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Keep revision 3' }));
    expect(mock.restore).not.toHaveBeenCalled();
    await user.dblClick(confirm());
    expect(mock.restore.mock.calls).toEqual([[7, 10, 3]]);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Revision 4 is now in use. It is a copy of revision 1.');
    expect(client.getQueryData(['template', 7])).toEqual({ currentRevision: { number: 4 } });
    expect(client.getQueryData(['compatibility', 7, '1'])).toBeUndefined();
  });

  it.each(['{Escape}', '{Enter}'])('changes nothing on %s, and gives the focus back', async (key) => {
    const { user } = mount();
    await open(user, 2);
    await user.keyboard(key);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mock.restore).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(within(row(2)).getByRole('button'));
  });

  it('reloads and keeps the message when the saved task changed, and sends the number that was on screen', async () => {
    mock.restore.mockRejectedValueOnce(new TemplateChangedError());
    const { user, client, show } = mount();
    await open(user, 1);
    show([revision(4), ...list]);
    await user.click(confirm());
    expect(mock.restore).toHaveBeenCalledWith(7, 10, 3);
    expect(client.getQueryState(['template', 7])!.isInvalidated).toBe(true);
    show([revision(4), ...list]);
    expect(screen.getByRole('alert').textContent).toBe('This saved task changed since you opened it. Look again before restoring.');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await open(user, 1);
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(confirm());
    expect(mock.restore).toHaveBeenLastCalledWith(7, 10, 4);
  });

  it('keeps the question open with the reason when restoring fails', async () => {
    mock.restore.mockRejectedValueOnce(new AutoMateError(ERROR_CODES.REVISION_INTEGRITY, 'The saved code no longer matches.'));
    const { user } = mount();
    await open(user, 1);
    await user.click(confirm());
    expect(within(screen.getByRole('alertdialog')).getByRole('alert').textContent).toBe('The saved code no longer matches.');
  });
});
