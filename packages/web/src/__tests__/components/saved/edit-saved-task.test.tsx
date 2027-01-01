// FEAT-121 TASK-001 and TASK-006: the Edit form sends only what changed and never loses what was typed.
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { deferred } from '../../support/deferred';
import { EditSavedTask } from '../../../components/saved/edit-saved-task';

const mock = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock('../../../api/template-queries', () => ({ updateTemplate: mock.update }));

const HOSTILE = '<img src=x onerror=alert(1)>';
const template = { id: 7, name: 'Monthly', description: 'Sum sales.', request: 'Sum sales.', manualMinutes: 150 as number | null, createdAt: '2026-09-26T00:00:00.000Z', updatedAt: '2026-09-26T00:00:00.000Z' };

function mount(overrides: Partial<typeof template> = {}) {
  const client = new QueryClient(); const onClose = vi.fn();
  client.setQueryData(['templates'], {}); client.setQueryData(['home'], {});
  const view = render(<StrictMode><QueryClientProvider client={client}><EditSavedTask template={{ ...template, ...overrides }} onClose={onClose} /></QueryClientProvider></StrictMode>);
  return { ...view, client, onClose, user: userEvent.setup() };
}
const save = () => screen.getByRole('button', { name: 'Save changes' });
const name = () => screen.getByLabelText<HTMLInputElement>('Name');
const description = () => screen.getByLabelText<HTMLTextAreaElement>('Description');
const byHand = () => screen.getByLabelText<HTMLInputElement>('How long would this take by hand? (optional)');

beforeEach(() => { mock.update.mockReset().mockResolvedValue({ saved: true }); });
afterEach(cleanup);

describe('EditSavedTask', () => {
  it('starts from the stored answers, with the focus on the name', () => {
    mount();
    expect([name().value, description().value, byHand().value, screen.getByLabelText<HTMLSelectElement>('Minutes or hours').value]).toEqual(['Monthly', 'Sum sales.', '2.5', 'hours']);
    expect(document.activeElement).toBe(name());
    expect(screen.getByText('This changes how the saved task is described, not what it does.')).toBeTruthy();
  });

  it.each([
    ['the name', async (user: ReturnType<typeof userEvent.setup>) => { await user.clear(name()); await user.type(name(), '  New  '); }, { name: 'New' }],
    ['the description', async (user) => { await user.clear(description()); await user.type(description(), 'Mine'); }, { description: 'Mine' }],
    ['a blank description', async (user) => { await user.clear(description()); }, { description: null }],
    ['a corrected time', async (user) => { await user.clear(byHand()); await user.type(byHand(), '3'); }, { manualMinutes: 180 }],
    ['a cleared time', async (user) => { await user.clear(byHand()); }, { manualMinutes: null }],
  ] as [string, (user: ReturnType<typeof userEvent.setup>) => Promise<void>, object][])('sends only %s, once for a double click, and refreshes what shows it', async (_case, type, request) => {
    const { user, client, onClose } = mount();
    const answer = deferred<object>();
    mock.update.mockReturnValue(answer.promise);
    await type(user);
    await user.dblClick(save());
    expect(mock.update.mock.calls).toEqual([[7, request]]);
    expect(onClose).not.toHaveBeenCalled();
    answer.resolve({ saved: true });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(client.getQueryData(['template', 7])).toEqual({ saved: true });
    expect(['templates', 'home'].map((key) => client.getQueryState([key])!.isInvalidated)).toEqual([true, true]);
    expect(onClose).toHaveBeenCalledWith(true);
  });

  it('adds a time that was skipped', async () => {
    const { user } = mount({ manualMinutes: null });
    await user.type(byHand(), '45');
    await user.click(save());
    expect(mock.update).toHaveBeenCalledWith(7, { manualMinutes: 45 });
  });

  it('sends nothing when nothing changed, or on Cancel', async () => {
    const { user, onClose } = mount();
    await user.click(save());
    await user.type(name(), 'x');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(mock.update).not.toHaveBeenCalled();
    expect(onClose.mock.calls).toEqual([[false], [false]]);
  });

  it('renames a saved task whose original request is longer than an edited one may be', async () => {
    const { user } = mount({ description: 'x'.repeat(3_000) });
    await user.type(name(), '!');
    await user.click(save());
    expect(mock.update).toHaveBeenCalledWith(7, { name: 'Monthly!' });
  });

  it('says what is wrong beside each field, focuses the first, and sends nothing', async () => {
    const { user } = mount();
    await user.clear(name());
    await user.clear(description()); await user.click(description()); await user.paste('x'.repeat(2_001));
    await user.clear(byHand()); await user.type(byHand(), 'soon');
    await user.click(save());
    expect(document.activeElement).toBe(name());
    expect(name().getAttribute('aria-describedby')).toBe(screen.getByText('Give the saved task a name.').id);
    expect(description().getAttribute('aria-describedby')).toContain(screen.getByText('Use at most 2,000 characters.').id);
    expect(byHand().getAttribute('aria-invalid')).toBe('true');
    expect(mock.update).not.toHaveBeenCalled();
    await user.type(name(), 'A');
    expect(screen.queryByText('Give the saved task a name.')).toBeNull();
  });

  it('keeps what was typed when saving fails, and can try again', async () => {
    mock.update.mockRejectedValueOnce(new Error('The server is not answering.'));
    const { user, onClose } = mount();
    await user.type(name(), ' 2');
    await user.click(save());
    expect((await screen.findByRole('alert')).textContent).toBe('The server is not answering.');
    expect(name().value).toBe('Monthly 2');
    expect(onClose).not.toHaveBeenCalled();
    await user.click(save());
    expect(onClose).toHaveBeenCalledWith(true);
  });

  it('shows markup as text', () => {
    const { container } = mount({ name: HOSTILE, description: HOSTILE });
    expect(container.querySelector('img')).toBeNull();
    expect(description().value).toBe(HOSTILE);
  });
});
