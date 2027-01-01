// TASK-009: run-view.tsx is the task page's single-run body moved, not rewritten.
// Each owning feature's leaf component is replaced by a vi.fn stub, so the
// assertions are by component identity: that exact export was mounted.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ConversationEvent, ExecutionStatus, ExecutionSummary, RunRecord } from '@automate/core';
import { RunView } from '../../../components/history/run-view';
import { RunIntentPanel } from '../../../components/verification/run-intent-panel';
import { ReviewPanel } from '../../../components/review/review-panel';
import { ArtifactList } from '../../../components/artifacts/artifact-list';
import { ClarificationCard } from '../../../components/conversation/clarification-card';
import { FavoriteButton } from '../../../components/artifacts/favorite-button';
import { RecordDetail } from '../../../components/history/record-detail';
import { fakeApi } from '../../support/fake-api';
import { artifact, list, run } from '../artifacts/artifact-fixtures';

const mock = vi.hoisted(() => ({ stream: null as unknown }));
vi.mock('../../../api/use-execution-stream', () => ({ useExecutionStream: () => mock.stream }));
vi.mock('../../../components/history/run-record-panel', () => ({ RunRecordPanel: () => null }));
vi.mock('../../../components/history/lineage-rail', () => ({ LineageRail: () => null }));
vi.mock('../../../components/history/task-inputs', () => ({ TaskInputs: () => null }));
vi.mock('../../../components/generation/generation-section', () => ({ GenerationSection: () => null, isGenerationRun: () => false }));
vi.mock('../../../components/saved/save-task-dialog', () => ({ SaveTaskDialog: () => null }));
vi.mock('../../../components/verification/verification-report', () => ({ VerificationReport: () => null }));
vi.mock('../../../components/verification/run-intent-panel', () => ({ RunIntentPanel: vi.fn(() => <div>intent gate</div>) }));
vi.mock('../../../components/review/review-panel', () => ({ ReviewPanel: vi.fn(() => <div>review panel</div>) }));
vi.mock('../../../components/artifacts/artifact-list', () => ({ ArtifactList: vi.fn(() => <div>artifact list</div>) }));
vi.mock('../../../components/conversation/clarification-card', () => ({ ClarificationCard: vi.fn(() => <div>clarification card</div>) }));
vi.mock('../../../api/verification-queries', () => ({
  getVerification: vi.fn(async () => ({})), getIntent: vi.fn(async () => ({ intentDigest: 'i'.repeat(64) })),
  getRun: vi.fn(async () => run()), decideApproval: vi.fn(), submitReview: vi.fn(),
}));
vi.mock('../../../api/artifact-queries', () => ({ getArtifacts: vi.fn(async () => list([artifact()])), artifactDownloadUrl: (id: number) => `/api/artifacts/${id}/download`, artifactArchiveUrl: (id: number) => `/api/executions/${id}/archive` }));
vi.mock('../../../api/clarification-mutations', () => ({ getClarifications: vi.fn(async () => [{ id: 5 }]) }));
vi.mock('../../../api/generation-queries', () => ({ retryExecution: vi.fn() }));

const at = '2026-09-26T10:00:00.000Z';
const summary = (status: ExecutionStatus): ExecutionSummary => ({ id: 9, taskId: 3, status, trigger: 'manual', retryOfExecutionId: null, provider: null, model: null, usage: {}, startedAt: at, completedAt: null, durationMs: null, error: null, createdAt: at });
const verified: ConversationEvent = { seq: 2, type: 'verification_finished', verificationRunId: 1, codeVersionId: 1, status: 'passed', blockingCount: 0, advisoryCount: 0, summary: 'All checks passed', runtimeDescription: 'Python 3.12', at };
const ran: ConversationEvent = { seq: 3, type: 'run_finished', scriptRunId: 1, status: 'succeeded', exitCode: 0, durationMs: 5, declaredOutputCount: 1, producedOutputCount: 1, outputTruncated: false, at };
const registered: ConversationEvent = { seq: 4, type: 'artifacts_registered', scriptRunId: 1, artifactCount: 1, undeclaredCount: 0, unregisteredOutputCount: 0, totalBytes: 10, at };
const asked: ConversationEvent = { seq: 2, type: 'clarification_requested', clarificationId: 5, at };
const prompt: ConversationEvent = { seq: 1, type: 'user_prompt', text: 'Total it', at };

let client: QueryClient;
/** As much of the run record as the page's wording needs. */
const recordWith = (files: number) => ({ execution: { runNumber: 1 }, inputs: Array.from({ length: files }, (_, id) => ({ id })), chain: { previous: null, next: [] }, evidence: null, scriptAccount: null }) as unknown as RunRecord;

function mount(status: ExecutionStatus, events: ConversationEvent[], record?: RunRecord) {
  mock.stream = { execution: summary(status), events: [prompt, ...events], connection: 'closed', retry: vi.fn() };
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  if (record) client.setQueryData(['run-record', 9], record);
  return render(<QueryClientProvider client={client}><RunView taskId="3" executionId={9} /></QueryClientProvider>);
}
beforeEach(() => { for (const component of [RunIntentPanel, ReviewPanel, ArtifactList, ClarificationCard]) vi.mocked(component).mockClear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('RunView extraction', () => {
  it('shows the reason a script failed in the result', async () => {
    const { getRun } = await import('../../../api/verification-queries');
    vi.mocked(getRun).mockResolvedValueOnce(run({ status: 'failed', exitCode: 1, stderr: "Traceback\nKeyError: 'region'\n" }));
    const view = mount('failed', [{ ...ran, status: 'failed', exitCode: 1 } as ConversationEvent]);
    await waitFor(() => expect(view.getByText("KeyError: 'region'")).toBeTruthy());
  });

  it('keeps the rest in one closed fold, and opens the conversation for a link to it', async () => {
    const view = mount('generating', []);
    expect(view.container.querySelectorAll('details[open]')).toHaveLength(0);
    window.location.hash = '#transcript';
    fireEvent(window, new HashChangeEvent('hashchange'));
    await waitFor(() => expect(document.activeElement?.id).toBe('transcript'));
    expect(view.container.querySelector('#more-about-run')?.hasAttribute('open')).toBe(true);
    window.history.replaceState(null, '', window.location.pathname);
  });

  it.each<[ExecutionStatus, ConversationEvent[], string]>([['generating', [], 'Writing code'], ['verifying', [], 'Checking the code'], ['executing', [verified], 'Running on your file']])('shows one panel, about what is happening, while %s', (status, events, title) => {
    const view = mount(status, events, recordWith(1));
    const headings = [...view.container.querySelectorAll('h2')].map((item) => item.textContent);
    expect(headings).toEqual([title]);
  });

  it.each<[string, number | undefined, string, string[]]>([
    ['without a file', 0, 'Working on an answer', ['Writing code', 'Working on it']],
    ['whose files are not known yet', undefined, 'Working on it', ['Writing code', 'Working on an answer']],
    ['with a file', 1, 'Writing code', ['Working on an answer', 'Working on it']],
  ])('says the same thing in the panel, the status line, and the conversation for a run %s', (_name, files, label, never) => {
    const started: ConversationEvent = { seq: 2, type: 'state_changed', from: 'pending', to: 'generating', at };
    const view = mount('generating', [started], files === undefined ? undefined : recordWith(files));
    expect(view.container.querySelector('h2')?.textContent).toBe(label);
    expect(view.getAllByRole('status').some((item) => item.textContent?.includes(label))).toBe(true);
    expect(view.container.querySelector('#transcript')?.textContent).toContain(label);
    for (const words of never) expect(view.container.textContent).not.toContain(words);
  });

  it('moves focus to the new panel after the person\'s own decision, and not after a change that happens by itself', async () => {
    const view = mount('awaiting_approval', [verified]);
    await waitFor(() => expect(RunIntentPanel).toHaveBeenCalled());
    const { decideApproval } = await import('../../../api/verification-queries');
    const next = (status: ExecutionStatus) => { mock.stream = { ...mock.stream as object, execution: summary(status) }; view.rerender(<QueryClientProvider client={client}><RunView taskId="3" executionId={9} /></QueryClientProvider>); };
    vi.mocked(decideApproval).mockResolvedValueOnce({ outcome: 'approved', approvalId: 1, runtimeChanges: [], status: 'executing' });
    await act(async () => { await vi.mocked(RunIntentPanel).mock.lastCall![0].onDecide('approved', false); });
    next('executing');
    expect(document.activeElement?.textContent).toBe('Running on your file');
    (document.activeElement as HTMLElement).blur();
    next('verifying');
    expect(document.activeElement).toBe(document.body);
  });
  it('reads the record again once when the run moves on, and not when it first appears', () => {
    mount('executing', [verified]).unmount();
    const view = mount('executing', [verified]);
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const show = () => view.rerender(<QueryClientProvider client={client}><RunView taskId="3" executionId={9} /></QueryClientProvider>);
    show();
    const records = () => invalidate.mock.calls.filter(([filter]) => (filter?.queryKey as unknown[])[0] === 'run-record');
    expect(records()).toHaveLength(0);
    mock.stream = { ...mock.stream as object, execution: summary('awaiting_review') };
    show(); show();
    expect(records()).toEqual([[{ queryKey: ['run-record', 9] }]]);
  });
  it('looks for the newest run again once a rejection started one', () => {
    mount('awaiting_review', [verified, ran]);
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    vi.mocked(ReviewPanel).mock.lastCall![0].onRetried!(10);
    expect(invalidate.mock.calls).toEqual([[{ queryKey: ['task', '3'] }], [{ queryKey: ['run-timeline', 3] }]]);
  });
  it('mounts FEAT-107\'s intent gate for a run at awaiting_approval', async () => {
    mount('awaiting_approval', [verified]);
    await waitFor(() => expect(RunIntentPanel).toHaveBeenCalled());
    expect(ReviewPanel).not.toHaveBeenCalled();
  });

  it('mounts FEAT-107\'s review panel for a run at awaiting_review', async () => {
    mount('awaiting_review', [verified, ran, registered]);
    await waitFor(() => expect(ReviewPanel).toHaveBeenCalled());
    expect(RunIntentPanel).not.toHaveBeenCalled();
  });

  it('mounts FEAT-109\'s artifact list for a completed run with artifacts', async () => {
    const view = mount('completed', [verified, ran, registered]);
    await waitFor(() => expect(ArtifactList).toHaveBeenCalled());
    const body = view.container.textContent ?? '';
    expect(body.indexOf('Result')).toBeLessThan(body.indexOf('How this run was made'));
    expect(body.indexOf('How this run was made')).toBeLessThan(body.indexOf('Conversation'));
    expect(body.indexOf('Result')).toBeLessThan(body.indexOf('More about this run'));
  });

  it('shows a favorite marked in the result also in the run record, and the other way round', async () => {
    fakeApi({ 'PUT /artifacts/1/favorite': (body) => ({ id: 1, ...(body as object) }) });
    const { getArtifacts } = await import('../../../api/artifact-queries');
    for (let read = 0; read < 2; read += 1) vi.mocked(getArtifacts).mockResolvedValueOnce(list([artifact({ executionId: 9 })]));
    vi.mocked(ArtifactList).mockImplementation(({ list: { artifacts } }) => <>{artifacts.map((entry) => <FavoriteButton key={entry.id} artifact={entry} />)}</>);
    try {
      const view = mount('completed', [verified, ran, registered]);
      view.rerender(<QueryClientProvider client={client}><RunView taskId="3" executionId={9} /><RecordDetail kind="outputs" executionId={9} /></QueryClientProvider>);
      const stars = () => view.getAllByRole('button', { name: 'Favorite: Totals' });
      const marks = () => stars().map((star) => star.getAttribute('aria-pressed'));
      await waitFor(() => expect(marks()).toEqual(['false', 'false']));
      fireEvent.click(stars()[0]!);
      await waitFor(() => expect(marks()).toEqual(['true', 'true']));
      fireEvent.click(stars()[1]!);
      await waitFor(() => expect(marks()).toEqual(['false', 'false']));
    } finally { vi.mocked(ArtifactList).mockImplementation(() => <div>artifact list</div>); }
  });

  it('puts the final text-only answer once above the conversation', async () => {
    const chunks: ConversationEvent[] = [{ seq: 2, type: 'assistant_text', text: 'Final ', at }, { seq: 3, type: 'assistant_text', text: 'answer', at }];
    const view = mount('completed', chunks);
    await waitFor(() => expect(view.container.textContent).toContain('Final answer'));
    const result = view.container.querySelector('[aria-label="Result"]');
    expect(result?.textContent).toContain('Final answer');
    expect(result?.textContent?.match(/Final answer/g)).toHaveLength(1);
  });

  it('mounts FEAT-105\'s clarification card for a waiting run', async () => {
    const view = mount('waiting', [asked]);
    await waitFor(() => expect(ClarificationCard).toHaveBeenCalled());
    // The question is asked once: in the panel, not again in the conversation.
    expect(view.getAllByText('clarification card')).toHaveLength(1);
    expect(view.container.querySelector('#transcript')?.textContent).toContain('It is at the top of this page.');
  });
});
