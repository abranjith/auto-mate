import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { HomeNumbers as Numbers, RecentResult } from '@automate/core';
import { HomeNumbers } from '../../../components/home/home-numbers';
import { RecentResults } from '../../../components/home/recent-results';
import { SavedShortcuts } from '../../../components/home/saved-shortcuts';
import { ds } from '../../../design-system/tokens';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params = {}, search, className, 'aria-label': label }: { children: ReactNode; to: string; params?: Record<string, string>; search?: Record<string, string>; className?: string; 'aria-label'?: string }) =>
    <a href={Object.entries(params).reduce((path, [name, value]) => path.replace(`$${name}`, value), to) + (search ? `?${new URLSearchParams(search)}` : '')} className={className} aria-label={label}>{children}</a>,
}));
afterEach(cleanup);
const HOSTILE = '<img src=x onerror=alert(1)>';
const href = (name: string) => screen.getByRole('link', { name }).getAttribute('href');
const twoDaysAgo = () => new Date(Date.now() - 2 * 86_400_000).toISOString();

describe('RecentResults', () => {
  const item = (patch: Partial<RecentResult> = {}): RecentResult => ({ taskId: 4, taskName: 'Monthly sales', executionId: 8, completedAt: twoDaysAgo(), firstInputName: 'november.xlsx', inputCount: 1, ...patch });
  it.each([
    ['one file', {}, 'november.xlsx · 2 days ago'],
    ['several files', { inputCount: 3 }, 'november.xlsx and 2 more · 2 days ago'],
    ['no file', { firstInputName: null, inputCount: 0 }, '2 days ago'],
    ['a hostile file name', { firstInputName: HOSTILE }, `${HOSTILE} · 2 days ago`],
  ])('tells the runs apart by their input: %s', (_name, patch, text) => {
    const { container } = render(<RecentResults items={[item(patch)]} hasMore={false} />);
    expect(container.querySelector('li p')?.textContent).toBe(text);
    expect(container.querySelector('img')).toBeNull();
    expect(href('Monthly sales')).toBe('/tasks/4/runs/8');
    expect(screen.queryByText('See all')).toBeNull();
  });
  it('leads to every finished task when there are more', () => {
    render(<RecentResults items={[item()]} hasMore />);
    expect(href('See all recent results')).toBe('/history?status=done');
  });
  it('wraps a long name without spaces', () => {
    const name = 'x'.repeat(120);
    render(<RecentResults items={[item({ taskName: name })]} hasMore={false} />);
    expect(screen.getByRole('link', { name }).className).toBe(ds.rowLink);
    expect(ds.rowLink).toContain('[overflow-wrap:anywhere]');
  });
  it('is not shown without results', () => expect(render(<RecentResults items={[]} hasMore={false} />).container.innerHTML).toBe(''));
});

describe('SavedShortcuts', () => {
  it('links the name to the saved task and the button to its file chooser', () => {
    const { container } = render(<SavedShortcuts hasMore items={[{ id: 2, name: 'Volunteer hours', lastRunAt: null }, { id: 3, name: HOSTILE, lastRunAt: twoDaysAgo() }]} />);
    expect(href('Volunteer hours')).toBe('/saved/2');
    expect(href('Run with another file: Volunteer hours')).toBe('/saved/2/run');
    expect(href(`Run with another file: ${HOSTILE}`)).toBe('/saved/3/run');
    expect(href('See all saved tasks')).toBe('/saved');
    expect([...container.querySelectorAll('li p')].map(({ textContent }) => textContent)).toEqual(['Never run', 'Last run 2 days ago']);
    expect(container.querySelector('img')).toBeNull();
  });
  it('is not shown without saved tasks', () => expect(render(<SavedShortcuts items={[]} hasMore={false} />).container.innerHTML).toBe(''));
});

describe('HomeNumbers', () => {
  const text = (numbers: Partial<Numbers>) => render(<HomeNumbers numbers={{ tasksCompleted: 12, savedTaskReruns: 5, filesProduced: 21, handTime: null, ...numbers }} />).container.textContent;
  const FROM = ' Counted from the tasks still on this computer.';
  it('says nothing about time without an estimate', () => expect(text({})).toBe(`12 tasks completed, 5 saved tasks run again, 21 files made.${FROM}`));
  it('uses the singular for one', () => expect(text({ tasksCompleted: 1, savedTaskReruns: 1, filesProduced: 1 })).toBe(`1 task completed, 1 saved task run again, 1 file made.${FROM}`));
  it('shows a zero once something was completed', () => expect(text({ tasksCompleted: 1, savedTaskReruns: 0, filesProduced: 0 })).toBe(`1 task completed, 0 saved tasks run again, 0 files made.${FROM}`));
  it('is not shown before the first completed task', () => expect(text({ tasksCompleted: 0, savedTaskReruns: 0, filesProduced: 0 })).toBe(''));
  it('says where the time comes from', () => expect(text({ savedTaskReruns: 2, handTime: { minutes: 180, reruns: 2 } })).toContain(' About 3 hours saved, from your own estimates. Counted'));
  it('says how many runs the time covers when it is not all of them', () => expect(text({ handTime: { minutes: 360, reruns: 4 } })).toContain(' About 6 hours saved, from your own estimates for 4 of the 5. Counted'));
});
