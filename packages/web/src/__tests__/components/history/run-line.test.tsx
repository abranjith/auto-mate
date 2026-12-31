import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { ExecutionStatus } from '@automate/core';
import { RunLine } from '../../../components/history/run-line';

afterEach(cleanup);
describe('RunLine', () => {
  it.each<[ExecutionStatus, string]>([['pending', 'Step 1 of 4: Asked'], ['generating', 'Step 2 of 4: Written'], ['waiting', 'Step 2 of 4: Written'], ['verifying', 'Step 2 of 4: Written'], ['awaiting_approval', 'Step 3 of 4: Your go-ahead'], ['executing', 'Step 4 of 4: Result'], ['awaiting_review', 'Step 4 of 4: Result']])('marks the current step for a run on a file that is %s', (status, step) => {
    const view = render(<RunLine status={status} runNumber={1} inputCount={1} />);
    const current = view.container.querySelectorAll('[aria-current="step"]');
    expect([...current].map((item) => item.textContent?.replace('›', ''))).toEqual([step]);
    expect(screen.getAllByRole('listitem')).toHaveLength(4);
    expect(view.container.textContent).not.toContain('Run 1');
  });

  it('announces the state while the trail is shown', () => {
    render(<RunLine status="awaiting_approval" inputCount={1} />);
    expect(screen.getByRole('status').textContent).toBe('Waiting for your go-ahead');
  });

  it.each<[string, ExecutionStatus, number | null, string]>([['a settled run', 'completed', 1, 'Run 2 · Done'], ['a failed run', 'failed', 1, "Run 2 · Didn't finish"], ['a task without a file', 'awaiting_review', 0, 'Run 2 · Waiting for your review'], ['a run whose files are not known yet', 'verifying', null, 'Run 2 · Checking the code'], ['an answer in words', 'generating', 0, 'Run 2 · Working on an answer'], ['a run at work before its files are known', 'generating', null, 'Run 2 · Working on it']])('shows the run number and state instead of the trail for %s', (_name, status, inputCount, expected) => {
    render(<RunLine status={status} runNumber={2} inputCount={inputCount} />);
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe(expected);
  });

  it('says a run was interrupted, and leaves out a number it does not know', () => {
    render(<RunLine status="failed" errorCode="EXECUTION_INTERRUPTED" inputCount={1} />);
    expect(screen.getByRole('status').textContent).toBe('Interrupted');
  });
});
