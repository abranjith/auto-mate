import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HISTORY_LIVE_REFRESH_MS, type HomeSummary, type TaskHistoryItem } from '@automate/core';
import { homeRefreshInterval } from '../../api/home-queries';
import { Failure } from '../support/fake-api';
import { connectedState, homeSummary, renderApp } from '../support/render-app';

const HOSTILE = '<img src=x onerror=alert(1)>';
const at = '2026-12-01T10:00:00.000Z';
const waiting = (id: number, status: 'waiting' | 'awaiting_approval' | 'awaiting_review', name = `Task ${id}`): TaskHistoryItem => ({
  task: { id, name, createdAt: at }, runCount: 1, inputCount: 1, latestOutputCount: 0,
  latestRun: { id: id + 100, status, trigger: 'manual', createdAt: at, completedAt: null, durationMs: null, errorCode: null, statusSince: at, reuse: null },
});
const result = { taskId: 4, taskName: 'Monthly sales', executionId: 8, completedAt: at, firstInputName: 'november.xlsx', inputCount: 1 };
const saved = { id: 2, name: 'Volunteer hours', lastRunAt: null };
const open = (home: Partial<HomeSummary> = {}, handlers = {}) => renderApp('/', connectedState({ home: homeSummary(home) }), { handlers });
const main = () => within(screen.getByRole('main'));
const headings = () => main().getAllByRole('heading', { level: 2 }).map(({ textContent }) => textContent);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('Home', () => {
  it('lists what waits, what can run again, and results, in that order, with one h1 and one New task', async () => {
    open({ needsYou: { items: [waiting(1, 'waiting')], hasMore: false }, savedTasks: { items: [saved], hasMore: false }, recentResults: { items: [result], hasMore: false } });
    await screen.findByText('Monthly sales');
    expect(headings()).toEqual(['Needs you', 'Run again', 'Recent results']);
    expect(main().getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(main().getAllByRole('link', { name: 'New task' }).map((link) => link.getAttribute('href'))).toEqual(['/new']);
    expect(main().queryByRole('link', { name: /^See all/ })).toBeNull();
  });

  it('links each waiting task to its own run, in the words of its next step', async () => {
    open({ needsYou: { items: [waiting(1, 'waiting'), waiting(2, 'awaiting_approval'), waiting(3, 'awaiting_review', HOSTILE)], hasMore: true } });
    await screen.findByText('Task 1');
    const hrefs = [['Answer a question: Task 1', 1], ['Approve the run: Task 2', 2], [`Review the result: ${HOSTILE}`, 3]] as const;
    for (const [name, id] of hrefs) expect(screen.getByRole('link', { name }).getAttribute('href')).toBe(`/tasks/${id}/runs/${id + 100}`);
    expect(screen.getByRole('link', { name: 'See all tasks that need you' }).getAttribute('href')).toBe('/history?status=needs_you');
    expect(document.querySelector('img')).toBeNull();
    expect(headings()).toEqual(['Needs you']);
  });

  it.each([[1, '1 task is running now.'], [3, '3 tasks are running now.']])('says how many tasks run: %i', async (runningCount, text) => {
    open({ runningCount });
    expect((await screen.findByRole('link', { name: text })).getAttribute('href')).toBe('/history?status=running');
    expect(main().queryByRole('heading', { level: 2 })).toBeNull();
  });

  it('shows one welcome panel, with the only New task, before the first task', async () => {
    open();
    await screen.findByRole('heading', { name: 'What can Auto-Mate do for you?' });
    expect(headings()).toHaveLength(1);
    expect(main().getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/new']);
  });

  it('offers New task while the summary loads', async () => {
    open({}, { 'GET /home': () => new Promise(() => undefined) });
    await screen.findByRole('heading', { name: 'Home' });
    expect(main().getByRole('link', { name: 'New task' })).toBeTruthy();
    expect(main().getByText('Loading…')).toBeTruthy();
  });

  it('still offers New task after a failure, and Try again reads it again', async () => {
    const { api } = open({}, { 'GET /home': () => new Failure(500, 'REPOSITORY_ERROR', 'Home could not be read.') });
    expect((await screen.findByRole('alert')).textContent).toMatch(/^Home could not be loaded\. Reference: \S+\.Try again$/);
    expect(main().getByRole('link', { name: 'New task' })).toBeTruthy();
    api.table['GET /home'] = () => homeSummary({ recentResults: { items: [result], hasMore: false } });
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Monthly sales')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('refuses an answer with a field it does not know', async () => {
    open({}, { 'GET /home': () => ({ ...homeSummary(), prompt: 'secret' }) });
    expect((await screen.findByRole('alert')).textContent).toContain('Home could not be loaded.');
    expect(document.body.textContent).not.toContain('secret');
  });

  it('reads the summary again when the person comes back to it', async () => {
    const { api, router } = open();
    await screen.findByRole('heading', { name: 'What can Auto-Mate do for you?' });
    await router.navigate({ to: '/new' });
    await screen.findByRole('heading', { name: 'New task' });
    await router.navigate({ to: '/' });
    await waitFor(() => expect(api.count('GET', '/home')).toBe(2));
  });
});

it('polls only while a task is running', () => {
  expect(homeRefreshInterval(homeSummary({ runningCount: 1 }))).toBe(HISTORY_LIVE_REFRESH_MS);
  expect(homeRefreshInterval(homeSummary({ needsYou: { items: [waiting(1, 'waiting')], hasMore: false } }))).toBe(false);
  expect(homeRefreshInterval(undefined)).toBe(false);
});
