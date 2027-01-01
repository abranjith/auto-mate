// FEAT-123 TASK-005: another AI model and another way, from the retry form.
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AutoMateError, ERROR_CODES } from '@automate/core';
import { RunAgainButton } from '../../../components/history/run-again-button';

const mock = vi.hoisted(() => ({ retry: vi.fn(), preview: vi.fn(), grant: vi.fn(), navigate: vi.fn(), save: vi.fn(), models: [] as { id: string; label: string }[], config: { provider: 'acme', model: 'small', thinking: 'high', auth: { kind: 'api-key' } } }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mock.navigate, Link: ({ children }: { children: ReactNode }) => <a href="/x">{children}</a> }));
vi.mock('../../../api/generation-queries', () => ({ retryExecution: mock.retry }));
vi.mock('../../../api/disclosure-queries', () => ({ getDisclosurePreview: mock.preview, grantDisclosureConsent: mock.grant }));
vi.mock('../../../components/disclosure/disclosure-review-panel', () => ({ DisclosureReviewPanel: ({ onApprove }: { onApprove: (value: object) => void }) => <button onClick={() => onApprove({ diagnostics: true, decisions: [] })}>Approve what is sent</button> }));
vi.mock('../../../api/agent-queries', async () => {
  const { useMutation } = await import('@tanstack/react-query');
  return { useAgentConfig: () => ({ data: mock.config }), useProviderCatalog: () => ({ data: { providers: [{ id: 'acme', label: 'Acme', credentialAvailable: true, suggestedModel: 'small', models: mock.models }, { id: 'other', label: 'Other', credentialAvailable: false, suggestedModel: 'x', models: [{ id: 'x', label: 'X' }] }] } }), useUpdateAgentConfig: () => useMutation({ mutationFn: mock.save }), messageFor: (error: Error) => error.message };
});

const WORDS = 'Find another way to do this.';
const mount = (props: Partial<Parameters<typeof RunAgainButton>[0]> = {}) => render(<QueryClientProvider client={new QueryClient()}><RunAgainButton taskId={3} executionId={9} uploadIds={[7]} anotherWay={WORDS} {...props} /></QueryClientProvider>);
const words = () => screen.getByRole<HTMLTextAreaElement>('textbox');
const change = () => screen.queryByRole('button', { name: 'Try another AI model' });
beforeEach(() => {
  for (const fn of [mock.retry, mock.preview, mock.grant, mock.navigate, mock.save]) fn.mockReset();
  mock.navigate.mockResolvedValue(undefined); mock.models = [{ id: 'small', label: 'Small' }, { id: 'large', label: 'Large' }]; mock.config = { ...mock.config, model: 'small' };
  mock.save.mockImplementation(async (next: typeof mock.config) => { mock.config = next; return next; });
});
afterEach(cleanup);

describe('another AI model', () => {
  const pick = async () => { await userEvent.click(change()!); await userEvent.selectOptions(screen.getByLabelText('AI model'), 'large'); await userEvent.click(screen.getByRole('button', { name: 'Save' })); };

  it('keeps the typed words, says what changes, starts nothing by itself, and then asks for approval again', async () => {
    mount();
    await userEvent.type(words(), 'Keep my words');
    await pick();
    expect((await screen.findByRole('status')).textContent).toBe('Auto-Mate now uses Large. When you try again, you approve what is sent to it.');
    expect(mock.save.mock.calls[0]![0]).toMatchObject({ provider: 'acme', model: 'large' });
    expect(words().value).toBe('Keep my words');
    expect(mock.retry).not.toHaveBeenCalled();
    mock.retry.mockRejectedValueOnce(new AutoMateError(ERROR_CODES.DISCLOSURE_CONSENT_STALE, 'Changed.')).mockResolvedValueOnce({ execution: { id: 10 } });
    mock.preview.mockResolvedValue({ uploadIds: [7], digest: 'a'.repeat(64) }); mock.grant.mockResolvedValue({ id: 11 });
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Approve what is sent' }));
    await waitFor(() => expect(mock.retry).toHaveBeenLastCalledWith(9, 'Keep my words', []));
    expect(mock.navigate).toHaveBeenCalledTimes(1);
  });

  it('says when the chosen model is gone, and keeps the choices open', async () => {
    mock.save.mockRejectedValue(new Error('That model is no longer offered.'));
    mount();
    await pick();
    expect((await screen.findByRole('alert')).textContent).toBe('That model is no longer offered.');
    expect(screen.getByLabelText('AI model')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Keep the current model' }));
    expect(change()).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('is left out with one model, and after a failure that had nothing to do with the code', () => {
    mock.models = [{ id: 'small', label: 'Small' }];
    mount();
    expect(change()).toBeNull();
    cleanup();
    mock.models = [{ id: 'small', label: 'Small' }, { id: 'large', label: 'Large' }];
    render(<QueryClientProvider client={new QueryClient()}><RunAgainButton taskId={3} executionId={9} uploadIds={[7]} /></QueryClientProvider>);
    expect(change()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ask for another way' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Run again' })).toBeTruthy();
  });

  it('mentions no approval for a task without files', async () => {
    mount({ uploadIds: [] });
    await pick();
    expect((await screen.findByRole('status')).textContent).toBe('Auto-Mate now uses Large.');
  });
});

describe('another way', () => {
  it('adds the words once, after what was typed, and moves to them', async () => {
    mount();
    await userEvent.type(words(), 'By month');
    await userEvent.dblClick(screen.getByRole('button', { name: 'Ask for another way' }));
    expect(words().value).toBe(`By month\n${WORDS}`);
    expect(document.activeElement).toBe(words());
    expect(mock.retry).not.toHaveBeenCalled();
  });

  it('starts from the words the approval gave, ready to edit', () => {
    mount({ initialGuidance: 'Do this without using git.' });
    expect(words().value).toBe('Do this without using git.');
    expect(document.activeElement).toBe(words());
  });
});
