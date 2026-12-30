// TASK-009: run-view.tsx is the task page's single-run body moved, not rewritten.
// Each owning feature's leaf component is replaced by a vi.fn stub, so the
// assertions are by component identity: that exact export was mounted.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ConversationEvent, ExecutionStatus, ExecutionSummary } from '@automate/core';
import { RunView } from '../../../components/history/run-view';
import { RunIntentPanel } from '../../../components/verification/run-intent-panel';
import { ReviewPanel } from '../../../components/review/review-panel';
import { ArtifactList } from '../../../components/artifacts/artifact-list';
import { ClarificationCard } from '../../../components/conversation/clarification-card';
import { artifact, list, run } from '../artifacts/artifact-fixtures';

const mock = vi.hoisted(() => ({ stream: null as unknown }));
vi.mock('../../../api/use-execution-stream', () => ({ useExecutionStream: () => mock.stream }));
vi.mock('../../../components/history/run-record-panel', () => ({ RunRecordPanel: () => null }));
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

function mount(status: ExecutionStatus, events: ConversationEvent[]) {
  mock.stream = { execution: summary(status), events: [prompt, ...events], connection: 'closed', retry: vi.fn() };
  return render(<QueryClientProvider client={new QueryClient()}><RunView taskId="3" executionId={9} /></QueryClientProvider>);
}
beforeEach(() => { for (const component of [RunIntentPanel, ReviewPanel, ArtifactList, ClarificationCard]) vi.mocked(component).mockClear(); });
afterEach(cleanup);

describe('RunView extraction', () => {
  it('shows the reason a script failed in the result', async () => {
    const { getRun } = await import('../../../api/verification-queries');
    vi.mocked(getRun).mockResolvedValueOnce(run({ status: 'failed', exitCode: 1, stderr: "Traceback\nKeyError: 'region'\n" }));
    const view = mount('failed', [{ ...ran, status: 'failed', exitCode: 1 } as ConversationEvent]);
    await waitFor(() => expect(view.getByText("KeyError: 'region'")).toBeTruthy());
  });

  it('opens the conversation while generating and closes it when finished', async () => {
    const view = mount('generating', []);
    expect(view.container.querySelector('#transcript')?.hasAttribute('open')).toBe(true);
    mock.stream = { ...mock.stream as object, execution: summary('completed') };
    view.rerender(<QueryClientProvider client={new QueryClient()}><RunView taskId="3" executionId={9} /></QueryClientProvider>);
    await waitFor(() => expect(view.container.querySelector('#transcript')?.hasAttribute('open')).toBe(false));
  });

  it('opens the conversation for a transcript link', async () => {
    const view = mount('completed', []);
    expect(view.container.querySelector('#transcript')?.hasAttribute('open')).toBe(false);
    window.location.hash = '#transcript';
    fireEvent(window, new HashChangeEvent('hashchange'));
    await waitFor(() => expect(view.container.querySelector('#transcript')?.hasAttribute('open')).toBe(true));
    window.history.replaceState(null, '', window.location.pathname);
  });

  it('keeps the conversation open when a person opened it during the run', async () => {
    const view = mount('generating', []);
    const summaryElement = view.container.querySelector('#transcript summary')!;
    fireEvent.click(summaryElement);
    fireEvent.click(summaryElement);
    mock.stream = { ...mock.stream as object, execution: summary('completed') };
    view.rerender(<QueryClientProvider client={new QueryClient()}><RunView taskId="3" executionId={9} /></QueryClientProvider>);
    expect(view.container.querySelector('#transcript')?.hasAttribute('open')).toBe(true);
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
    mount('waiting', [asked]);
    await waitFor(() => expect(ClarificationCard).toHaveBeenCalled());
  });
});
