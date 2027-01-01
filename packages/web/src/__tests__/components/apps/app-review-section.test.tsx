// FEAT-125 TASK-004/005: trying an app on the run page, then answering.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { APP_FIX_REQUEST, APP_SAVING_OFF, APP_TRIAL_NOTICE, type AppCandidate, type ExecutionSummary } from '@automate/core';
import { AppReviewSection } from '../../../components/apps/app-review-section';
import { ds } from '../../../design-system/tokens';
import { Failure, fakeApi, renderWithClient, type Handler } from '../../support/fake-api';
import { AT, candidate, connectApp, CONNECTED, frameLoads, HOSTILE, pass, say, SENDING, setBrowser, SHA, theFrame } from './app-fixtures';

vi.mock('@tanstack/react-router', () => import('../../support/link-double'));
const execution = { id: 9, taskId: 3, status: 'awaiting_review' } as ExecutionSummary;
const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTimeAsync(ms) });

function show(file: Partial<AppCandidate> = {}, handlers: Record<string, Handler> = {}) {
  const made = candidate(file);
  const api = fakeApi({
    ...CONNECTED, 'GET /executions/9/app': () => made,
    'POST /executions/9/app/open-check': (body) => { const { result, problem } = body as { result: 'passed' | 'failed'; problem?: AppCandidate['openProblem'] }; return { ...made, openCheck: result, openProblem: problem ?? null }; },
    'POST /executions/9/review': (body) => ((body as { verdict: string }).verdict === 'accepted' ? { status: 'completed', retryExecutionId: null, savedApp: { appId: 5, versionNumber: 1 } } : { status: 'rejected', retryExecutionId: 10 }),
    ...handlers,
  });
  const onActed = vi.fn(); const onRetried = vi.fn();
  renderWithClient(<AppReviewSection execution={execution} onActed={onActed} onRetried={onRetried} />, { strict: true });
  return { api, onActed, onRetried, checks: () => api.calls.filter(({ path }) => path.endsWith('/open-check')).map(({ body }) => body), reviews: () => api.calls.filter(({ path }) => path.endsWith('/review')).map(({ body }) => body) };
}
const click = (name: string) => user.click(screen.getByRole('button', { name }));
/** Open the app and, without a problem, let the check pass. */
async function tryIt(passes = true) {
  await user.click(await screen.findByRole('button', { name: 'Try it' }));
  const port = connectApp();
  frameLoads();
  await say(port, { type: 'loaded' });
  if (passes) { await pass(1_000); await screen.findByText('It opened without errors.'); }
  return port;
}
const filled = () => [...document.querySelectorAll('button')].filter(({ className }) => className === ds.btnMain).map(({ textContent }) => textContent);

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); setBrowser('Google Chrome'); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); setBrowser(); });

describe('before it is opened', () => {
  it('starts nothing, offers only Try it, and shows what the AI wrote as text', async () => {
    const { api } = show({ name: HOSTILE, summary: `${HOSTILE} two` });
    expect((await screen.findByRole('heading', { level: 2 })).textContent).toBe(HOSTILE);
    expect(screen.getByText(`${HOSTILE} two`)).toBeTruthy();
    expect(document.querySelector('img, iframe')).toBeNull();
    expect(filled()).toEqual(['Try it']);
    expect(screen.queryByRole('button', { name: 'Keep this app' })).toBeNull();
    expect(api.calls.some(({ path }) => path.includes('content'))).toBe(false);
    expect(document.getElementById('review')).toBeTruthy();
  });

  it('can load the file again after a failure', async () => {
    const { api } = show({}, { 'GET /executions/9/app': () => new Failure(500, 'INTERNAL_ERROR', 'No.') });
    expect((await screen.findByRole('alert')).textContent).toMatch(/^The app could not be loaded\./);
    api.table['GET /executions/9/app'] = () => candidate();
    await click('Try again');
    expect(await screen.findByRole('button', { name: 'Try it' })).toBeTruthy();
  });
});

describe('the check', () => {
  it('opens a frame that may only run scripts, says so above it, and then asks', async () => {
    const { checks } = show();
    await user.click(await screen.findByRole('button', { name: 'Try it' }));
    const frame = theFrame();
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect([frame.getAttribute('referrerpolicy'), frame.getAttribute('src'), frame.title]).toEqual(['no-referrer', '/api/executions/9/app/content', 'Trial of Tip calculator']);
    expect(screen.getByText(APP_TRIAL_NOTICE).compareDocumentPosition(frame)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getByRole('status').textContent).toBe('Checking that it opens…');
    expect(screen.queryByRole('button', { name: 'Keep this app' })).toBeNull();
    expect(document.activeElement?.id).toBe('current-step');
    const port = connectApp(); frameLoads();
    await say(port, { type: 'loaded' });
    await pass(1_000);
    expect(await screen.findByText('It opened without errors.')).toBeTruthy();
    expect(checks()).toEqual([{ sha256: SHA, result: 'passed' }]);
    expect(theFrame()).toBe(frame);
    expect(filled()).toEqual(['Keep this app']);
  });

  it('removes an app that fails, says why, and never offers to keep it', async () => {
    const { checks } = show();
    const port = await tryIt(false);
    await say(port, { type: 'problem', kind: 'error', errorName: 'TypeError', line: 12 });
    expect(await screen.findByText('The app stopped with an error (TypeError) on line 12.')).toBeTruthy();
    expect(document.querySelector('iframe')).toBeNull();
    expect(port.closed).toBe(true);
    await waitFor(() => expect(checks()).toEqual([{ sha256: SHA, result: 'failed', problem: { kind: 'error', errorName: 'TypeError', line: 12 } }]));
    expect(filled()).toEqual(['Ask the AI to fix it']);
    expect(screen.queryByRole('button', { name: 'Keep this app' })).toBeNull();
    await waitFor(() => expect(screen.getByText(SENDING)).toBeTruthy());
  });

  it('fails an app that loops, one that leaves, and one that floods', async () => {
    const { checks } = show();
    await user.click(await screen.findByRole('button', { name: 'Try it' }));
    connectApp();
    await pass(10_000);
    expect(await screen.findByText('The app did not finish opening within 10 seconds.')).toBeTruthy();
    await click('Check again');
    connectApp(); frameLoads(); frameLoads();
    expect(await screen.findByText('The app tried to open another page, so it was closed.')).toBeTruthy();
    await click('Check again');
    const port = connectApp();
    for (let count = 0; count < 101; count += 1) await say(port, 'noise');
    expect(await screen.findByRole('button', { name: 'Ask the AI to fix it' })).toBeTruthy();
    await waitFor(() => expect(checks().map((body) => (body as { problem: { kind: string } }).problem.kind)).toEqual(['timeout', 'left', 'error']));
  });

  it('can turn a stored failure into a pass', async () => {
    show({ openCheck: 'failed', openProblem: { kind: 'timeout' } });
    expect(await screen.findByText('The app did not finish opening within 10 seconds.')).toBeTruthy();
    expect(document.querySelector('iframe')).toBeNull();
    await click('Check again');
    const port = connectApp(); frameLoads(); await say(port, { type: 'loaded' }); await pass(1_000);
    expect(await screen.findByRole('button', { name: 'Keep this app' })).toBeTruthy();
  });

  it('only mentions an error that comes after it passed', async () => {
    const { checks } = show();
    const port = await tryIt();
    await say(port, { type: 'problem', kind: 'rejection' });
    expect(screen.getByRole('alert').textContent).toBe('Something in the app failed while it was opening.');
    expect(screen.getByRole('button', { name: 'Keep this app' })).toBeTruthy();
    expect(checks()).toHaveLength(1);
  });

  it('blames nobody when the file could not be read, and records nothing', async () => {
    const { checks } = show();
    await user.click(await screen.findByRole('button', { name: 'Try it' }));
    frameLoads(); await pass(2_000);
    expect(screen.getByRole('status').textContent).toBe('The app could not be loaded.');
    await click('Try again');
    expect(theFrame()).toBeTruthy();
    expect(checks()).toEqual([]);
  });

  it('does not offer to keep an app whose check was not stored', async () => {
    show({}, { 'POST /executions/9/app/open-check': () => new Failure(500, 'INTERNAL_ERROR', 'Not stored.') });
    await tryIt(false); await pass(1_000);
    expect(await screen.findByText('Not stored.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Keep this app' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});

describe('data during a trial', () => {
  const copy = { 'GET /apps/5/data': () => ({ value: { kept: 1 }, revision: 2, updatedAt: AT }) };
  const loadValue = async (port: Awaited<ReturnType<typeof tryIt>>, id = 1) => { await say(port, { type: 'load', id }); await waitFor(() => expect(port.sent).toContainEqual(expect.objectContaining({ type: 'load_result', id }))); return (port.sent.find((message) => (message as { id?: number; type: string }).id === id && (message as { type: string }).type === 'load_result') as { value: unknown }).value; };

  it('is empty for a new app', async () => {
    const { api } = show();
    expect(await loadValue(await tryIt())).toBeNull();
    expect(api.calls.some(({ path }) => path.endsWith('/data'))).toBe(false);
  });

  it('is a copy for a change, and what is entered goes nowhere', async () => {
    const { api } = show({ app: { id: 5, name: 'Chores' } }, copy);
    const port = await tryIt();
    expect(await loadValue(port)).toEqual({ kept: 1 });
    await say(port, { type: 'save', id: 2, value: 'tried' });
    expect(await loadValue(port, 3)).toBe('tried');
    expect(api.calls.filter(({ method }) => method === 'PUT')).toEqual([]);
  });

  it('is never asked for in a browser that may not keep it', async () => {
    setBrowser();
    const { api } = show({ app: { id: 5, name: 'Chores' } }, copy);
    const port = await tryIt();
    expect(await loadValue(port)).toBeNull();
    expect(screen.getByText(APP_SAVING_OFF)).toBeTruthy();
    expect(api.calls.some(({ path }) => path.endsWith('/data'))).toBe(false);
  });

  it('says when the copy could not be loaded', async () => {
    show({ app: { id: 5, name: 'Chores' } });
    expect(await loadValue(await tryIt())).toBeNull();
    expect(screen.getByRole('alert').textContent).toMatch(/this trial starts empty/);
  });
});

describe('the answer', () => {
  it('keeps the app once on a double click, under the name the person typed', async () => {
    const { api, reviews, onActed } = show();
    await tryIt();
    const name = screen.getByRole('textbox', { name: 'Name' });
    await user.clear(name);
    await click('Keep this app');
    expect(screen.getByRole('alert').textContent).toBe('Give the app a name.');
    expect(reviews()).toEqual([]);
    await user.type(name, ' My tips ');
    await api.whileUnanswered(() => user.dblClick(screen.getByRole('button', { name: 'Keep this app' })));
    await waitFor(() => expect(reviews()).toEqual([{ verdict: 'accepted', appName: 'My tips' }]));
    expect(onActed.mock.calls).toEqual([[true]]);
  });

  it('starts from the name of the app it changes, and says why it was not kept', async () => {
    const { onActed } = show({ app: { id: 5, name: 'Chores' } }, { 'GET /apps/5/data': () => ({ value: null, revision: 0, updatedAt: null }), 'POST /executions/9/review': () => new Failure(409, 'MINI_APP_CHANGED', 'This app changed.') });
    await tryIt();
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' }).value).toBe('Chores');
    await click('Keep this app');
    expect((await screen.findByRole('alert')).textContent).toBe('This app changed.');
    expect(onActed.mock.calls).toEqual([[true], [false]]);
  });

  it("says what Something's wrong sends before it is sent", async () => {
    const { api, reviews, onRetried } = show();
    await tryIt();
    await click("Something's wrong");
    expect(await screen.findByText(SENDING)).toBeTruthy();
    expect(theFrame()).toBeTruthy();
    await click('Try again with this');
    expect(reviews()).toEqual([]);
    await user.type(screen.getByRole('textbox'), 'Wrong total');
    await api.whileUnanswered(() => user.dblClick(screen.getByRole('button', { name: 'Try again with this' })));
    await waitFor(() => expect(onRetried).toHaveBeenCalledWith(10));
    expect(reviews()).toEqual([{ verdict: 'rejected', feedback: 'Wrong total' }]);
  });

  it('asks for a fix once, with the fixed sentence and nothing of the app', async () => {
    const { api, reviews } = show({ openCheck: 'failed', openProblem: { kind: 'error' } });
    const button = await screen.findByRole('button', { name: 'Ask the AI to fix it' });
    await api.whileUnanswered(() => user.dblClick(button));
    await waitFor(() => expect(reviews()).toEqual([{ verdict: 'rejected', feedback: APP_FIX_REQUEST }]));
  });

  it('cannot send anything without an AI service', async () => {
    show({ openCheck: 'failed', openProblem: { kind: 'error' } }, { 'GET /agent/readiness': () => ({ status: 'unconfigured', problem: null, checkedAt: null }) });
    await screen.findByText('No AI service is connected.');
    expect(screen.getByRole('button', { name: 'Ask the AI to fix it' }).hasAttribute('disabled')).toBe(true);
  });

  it('only takes a request for an app that got a newer version meanwhile', async () => {
    const { reviews } = show({ app: { id: 5, name: 'Chores' }, outdated: true }, { 'GET /apps/5/data': () => ({ value: null, revision: 0, updatedAt: null }) });
    await tryIt();
    expect(screen.queryByRole('button', { name: 'Keep this app' })).toBeNull();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Add dates' } });
    await click('Try again with this');
    await waitFor(() => expect(reviews()).toEqual([{ verdict: 'rejected', feedback: 'Add dates' }]));
  });

  it('offers nothing for an app that was deleted meanwhile', async () => {
    show({ outdated: true });
    expect((await screen.findByRole('alert')).textContent).toMatch(/was deleted/);
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});
