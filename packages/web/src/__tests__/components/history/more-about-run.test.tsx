import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ExecutionSummary } from '@automate/core';
import { MoreAboutRun } from '../../../components/history/more-about-run';
import { revealSection } from '../../../components/shared/current-step';

const DESCRIPTION = 'Line one\n<script>alert(1)</script>\n=SUM(A1)';
const at = '2026-09-26T10:00:00.000Z';
vi.mock('../../../api/task-queries', () => ({ getTask: async () => ({ task: { id: 3, name: 'Monthly', description: DESCRIPTION, createdAt: at, updatedAt: at }, executions: [], counts: { runs: 1, inputs: 0, outputs: 0, openRunId: null } }) }));
vi.mock('../../../components/history/run-record-panel', () => ({ RunRecordPanel: () => <p>record</p> }));
vi.mock('../../../components/history/lineage-rail', () => ({ LineageRail: () => <p>runs</p> }));
vi.mock('../../../components/history/task-inputs', () => ({ TaskInputs: () => <p>files</p> }));
vi.mock('../../../components/history/delete-task-dialog', () => ({ DeleteTaskDialog: () => null }));

const execution: ExecutionSummary = { id: 912, taskId: 3, status: 'completed', trigger: 'manual', retryOfExecutionId: null, provider: null, model: null, usage: { costUsd: 0.0123, turns: 2, inputTokens: 12, outputTokens: 4 }, startedAt: null, completedAt: null, durationMs: 192_000, error: null, createdAt: at };
const ui = (technical = false, patch: Partial<ExecutionSummary> = {}, onTechnicalChange = vi.fn()) => <QueryClientProvider client={new QueryClient()}><MoreAboutRun taskId={3} execution={{ ...execution, ...patch }} events={[]} runNumber={2} inputCount={1} technical={technical} onTechnicalChange={onTechnicalChange} /></QueryClientProvider>;
afterEach(cleanup);

describe('MoreAboutRun', () => {
  it('holds the facts, the four sections, the switch, and Delete task, closed at first', async () => {
    const view = render(ui());
    expect([...view.container.querySelectorAll('summary')].map((item) => item.textContent)).toEqual(['More about this run', 'What you asked', 'How this run was made', 'Conversation', 'Other runs of this task']);
    expect(view.container.querySelectorAll('details[open]')).toHaveLength(0);
    expect(screen.getByText('Run 2 · 3 minutes 12 seconds · Cost $0.0123')).toBeTruthy();
    expect(await screen.findByText('Delete task')).toBeTruthy();
    expect(view.container.textContent).not.toContain('912');
  });

  it('shows the request as text, with its line breaks', async () => {
    const view = render(ui());
    await screen.findByText('Delete task');
    expect([...view.container.querySelectorAll('p')].some((item) => item.textContent === DESCRIPTION)).toBe(true);
    expect(view.container.querySelector('script')).toBeNull();
  });

  it('shows token counts only with technical details on', async () => {
    const change = vi.fn();
    const view = render(ui(false, {}, change));
    expect(view.container.textContent).not.toContain('input tokens');
    view.container.querySelector('details')!.open = true;
    await userEvent.click(screen.getByRole('switch', { name: 'Show technical details' }));
    expect(change).toHaveBeenCalledWith(true);
    view.rerender(ui(true));
    expect(screen.getByText('2 turns · 12 input tokens · 4 output tokens')).toBeTruthy();
  });

  it('leaves out a cost that was not reported, and says when a run is not finished', () => {
    render(ui(true, { usage: {}, durationMs: null }));
    expect(screen.getByText('Run 2 · Not finished yet')).toBeTruthy();
  });

  it('opens every fold around a linked section and moves focus to it', () => {
    const view = render(ui());
    revealSection('transcript');
    expect([...view.container.querySelectorAll('details[open]')].map((item) => item.id)).toEqual(['more-about-run', 'transcript']);
    expect(document.activeElement?.id).toBe('transcript');
    expect(() => revealSection('no-such-section')).not.toThrow();
  });
});
