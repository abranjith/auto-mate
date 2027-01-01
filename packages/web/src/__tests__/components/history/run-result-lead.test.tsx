// FEAT-117 TASK-011: the result, what was counted, and the question in one panel.
// Only the API is replaced; every component is the real one.
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ConversationEvent, ExecutionStatus, ExecutionSummary, RunRecord, SavePreviewResponse } from '@automate/core';
import { RunResultLead, type RunResultLeadProps } from '../../../components/history/run-result-lead';
import { submitReview } from '../../../api/verification-queries';
import { getSavePreview } from '../../../api/template-queries';
import { artifact, list, run } from '../artifacts/artifact-fixtures';
import { evidence, output, table } from '../evidence/evidence-fixtures';

vi.mock('@tanstack/react-router', () => ({ Link: ({ children }: { children: ReactNode }) => <a href="/x">{children}</a>, useNavigate: () => vi.fn() }));
vi.mock('../../../api/history-queries', () => ({ getRunTimeline: vi.fn(async () => ({ items: [{ id: 9 }] })) }));
vi.mock('../../../api/verification-queries', () => ({ getRun: vi.fn(async () => run()), submitReview: vi.fn() }));
vi.mock('../../../api/generation-queries', () => ({ getAttempts: vi.fn(async () => ({ attempts: [] })) }));
vi.mock('../../../api/template-queries', () => ({ getSavePreview: vi.fn(), saveExecution: vi.fn() }));
vi.mock('../../../components/history/run-again-button', () => ({ RunAgainButton: () => <button type="button">Run again</button> }));
vi.mock('../../../components/setup/provider-notice', () => ({ ProviderNotice: () => null }));

const at = '2026-12-31T10:00:00.000Z';
const ran: ConversationEvent = { seq: 3, type: 'run_finished', scriptRunId: 1, status: 'succeeded', exitCode: 0, durationMs: 5, declaredOutputCount: 1, producedOutputCount: 1, outputTruncated: false, at };
const execution = (status: ExecutionStatus): ExecutionSummary => ({ id: 9, taskId: 3, status, trigger: 'manual', retryOfExecutionId: null, provider: null, model: null, usage: {}, startedAt: at, completedAt: null, durationMs: null, error: null, createdAt: at });
const record = (status: ExecutionStatus, over: Partial<RunRecord> = {}) => ({ execution: { ...execution(status), runNumber: 1, errorCode: null, errorMessage: null }, personWords: { guidance: null, reviewFeedback: null }, chain: { previous: null, next: [] }, inputs: [], reuse: null, checks: null, evidence: evidence(), scriptAccount: ['Left out 2 rows.'], ...over } as unknown as RunRecord);
const saveable: SavePreviewResponse = { saveable: true, reason: null, alreadySaved: null, defaultName: 'Totals', promoteTarget: null, keeps: { inputs: [], ruleCount: 0, noteCount: 0, settings: [] }, lostSettings: [], readsWallClock: [] };

function show(status: ExecutionStatus, over: Partial<RunResultLeadProps> = {}) {
  const props: RunResultLeadProps = { execution: execution(status), events: [ran], artifacts: list([artifact()]), record: record(status), ...over };
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><RunResultLead {...props} /></QueryClientProvider>);
}
const filled = (container: HTMLElement) => [...container.querySelectorAll('button, a')].filter((item) => /(^|\s)bg-\[var\(--accent\)\]/.test(item.className)).map((item) => item.textContent);
beforeEach(() => { vi.mocked(submitReview).mockReset().mockResolvedValue({ status: 'completed', retryExecutionId: null } as never); vi.mocked(getSavePreview).mockReset().mockResolvedValue(saveable); });
afterEach(cleanup);

describe('RunResultLead while a result waits for the person', () => {
  it('has one panel: the file with its count, the account, then the question, once', async () => {
    const { container } = show('awaiting_review');
    const result = screen.getByRole('region', { name: 'Result' });
    const text = result.textContent ?? '';
    const order = ['10→8 rows', '2 fewer than your file.', 'Added column: days_waiting.', 'What the script says it did', 'Left out 2 rows.', 'Did this do what you wanted?'].map((part) => text.indexOf(part));
    expect(order.every((position, index) => position >= 0 && (index === 0 || position > order[index - 1]!))).toBe(true);
    expect(text.split('Did this do what you wanted?')).toHaveLength(2);
    expect(within(result).getAllByText('Totals')).toHaveLength(1);
    expect(filled(container)).toEqual(['Yes, this is what I wanted']);
    container.querySelector<HTMLElement>('#review')!.focus();
    expect(document.activeElement?.id).toBe('review');
  });

  it('points out an empty table before anything else', () => {
    show('awaiting_review', { record: record('awaiting_review', { evidence: evidence({}, [output({ tables: [table({ rowCount: 0 })] })]) }) });
    expect(screen.getByRole('region', { name: 'Result' }).textContent).toMatch(/^Resulttotals\.csv has no rows\./);
  });

  it.each<[string, Partial<RunResultLeadProps>, RegExp]>([
    ['loading', { record: undefined }, /Counting rows and columns/],
    ['read before the run settled', { record: record('executing', { evidence: null }) }, /Counting rows and columns/],
    ['unavailable', { record: undefined, recordFailed: true }, /could not measure this result/],
    ['absent', { record: record('awaiting_review', { evidence: null, scriptAccount: null }) }, /did not measure the results of this run/],
  ])('can be answered both ways while the evidence is %s', async (_name, over, sentence) => {
    const onActed = vi.fn();
    show('awaiting_review', { ...over, onActed });
    expect(screen.getByRole('region', { name: 'Result' }).textContent).toMatch(sentence);
    await userEvent.dblClick(screen.getByRole('button', { name: 'Yes, this is what I wanted' }));
    expect(vi.mocked(submitReview).mock.calls).toEqual([[9, { verdict: 'accepted' }]]);
    expect(onActed.mock.calls).toEqual([[true]]);
    cleanup();
    show('awaiting_review', over);
    await userEvent.click(screen.getByRole('button', { name: /^No/ }));
    await userEvent.type(screen.getByRole('textbox'), 'Wrong month');
    await userEvent.click(screen.getByRole('button', { name: 'Try again with this' }));
    expect(submitReview).toHaveBeenLastCalledWith(9, { verdict: 'rejected', feedback: 'Wrong month' });
  });

  it('says when the answer was not saved, and takes it again', async () => {
    vi.mocked(submitReview).mockRejectedValueOnce(new Error('Not saved.'));
    const onActed = vi.fn();
    show('awaiting_review', { onActed });
    await userEvent.click(screen.getByRole('button', { name: 'Yes, this is what I wanted' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Not saved.');
    expect(onActed.mock.calls).toEqual([[true], [false]]);
    await userEvent.click(screen.getByRole('button', { name: 'Yes, this is what I wanted' }));
    expect(submitReview).toHaveBeenCalledTimes(2);
  });

  it('keeps the repair and replay steps for a saved-code run', async () => {
    vi.mocked(submitReview).mockResolvedValue({ status: 'rejected', retryExecutionId: null, nextSteps: ['repair'] } as never);
    show('awaiting_review', { events: [{ seq: 1, type: 'reuse_started' } as ConversationEvent, ran] });
    await userEvent.click(screen.getByRole('button', { name: /^No/ }));
    await userEvent.type(screen.getByRole('textbox'), 'Wrong');
    await userEvent.click(screen.getByRole('button', { name: 'Save feedback' }));
    expect(await screen.findByText('Repair with AI')).toBeTruthy();
    expect(screen.getByText('Run again exactly')).toBeTruthy();
  });
});

describe('RunResultLead after the run is settled', () => {
  it('offers to save in place of the question, keeps the counts, and fills only one button', async () => {
    const { container } = show('completed');
    const offer = screen.getByRole('region', { name: 'Do this again next month?' });
    expect(offer.querySelector('#current-step')).toBeTruthy();
    await waitFor(() => expect(within(offer).getByRole('button', { name: 'Save this task' }).hasAttribute('disabled')).toBe(false));
    expect(screen.queryByText('Did this do what you wanted?')).toBeNull();
    expect(screen.getByRole('region', { name: 'Result' }).textContent).toContain('10→8 rows');
    expect(filled(container)).toEqual(['Save this task']);
    await userEvent.click(screen.getByRole('button', { name: 'Save this task' }));
    expect(filled(container)).toEqual(['Save task']);
  });

  it('says where a saved run is, without the offer', async () => {
    vi.mocked(getSavePreview).mockResolvedValue({ ...saveable, saveable: false, alreadySaved: { templateId: 3, name: 'Quarterly', revisionNumber: 2 } });
    const { container } = show('completed');
    expect(await screen.findByText('Quarterly')).toBeTruthy();
    expect(screen.queryByText('Do this again next month?')).toBeNull();
    expect(filled(container)).toEqual([]);
  });

  it('shows the files of a failed run without evidence, an account, or a question', async () => {
    const { container } = show('failed', { events: [{ ...ran, status: 'failed', exitCode: 1 } as ConversationEvent], record: record('failed', { evidence: null, scriptAccount: null }) });
    await waitFor(() => expect(screen.getByLabelText('What happened, and what to do next')).toBeTruthy());
    expect(container.textContent).toContain('totals.csv');
    expect(container.textContent).not.toMatch(/did not measure|script says|script did not say|Did this do/);
  });
});
