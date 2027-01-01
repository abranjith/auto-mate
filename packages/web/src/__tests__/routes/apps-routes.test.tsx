// FEAT-125 TASK-005 to TASK-010: the Apps pages, over the whole app and a scripted server.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { APP_OPEN_ELSEWHERE, APP_SAVING_OFF, APP_STORAGE_FULL, type AppDetail } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { AT, connectApp, detail, frameLoads, HOSTILE, listItem, say, SENDING, setBrowser, theFrame, version } from '../components/apps/app-fixtures';
import { deferred } from '../support/deferred';
import { Failure, type Handler } from '../support/fake-api';
import { connectedState, renderApp } from '../support/render-app';

beforeEach(() => { setBrowser('Microsoft Edge'); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); setBrowser(); document.getElementById('root')?.remove(); });
const open = (path: string, handlers: Record<string, Handler> = {}) => renderApp(path, connectedState(), { strict: true, handlers });
const one = (patch: Partial<AppDetail> = {}, handlers: Record<string, Handler> = {}): Record<string, Handler> => ({ 'GET /apps/5': () => detail(patch), 'GET /apps/5/data': () => ({ value: ['kept'], revision: 7, updatedAt: AT }), 'GET /apps/5/versions': () => ({ items: [version(3), version(2, { restoredFrom: 1 }), version(1, { summary: HOSTILE })], nextCursor: null, hasMore: false }), 'GET /apps': () => ({ items: [], nextCursor: null, hasMore: false }), ...handlers });
const page = (ids: number[], nextCursor: string | null = null) => ({ items: ids.map((id) => listItem(id)), nextCursor, hasMore: nextCursor !== null });
const click = async (name: string | RegExp) => userEvent.click(await screen.findByRole('button', { name }));
const filled = () => [...document.querySelectorAll('button, a')].filter(({ className }) => className === ds.btnMain).map(({ textContent }) => textContent);

describe('the list', () => {
  it('has a name, summary, version, Pin, and Open for each app, as text, and starts none', async () => {
    open('/apps', { 'GET /apps': () => ({ items: [listItem(2, { name: HOSTILE, versionNumber: 4, pinned: true }), listItem(1)], nextCursor: null, hasMore: false }) });
    const [row] = await screen.findAllByRole('listitem');
    expect(row!.textContent).toBe(`${HOSTILE}Does 2.Version 4PinOpen`);
    expect(within(row!).getByRole('button', { name: `Pin to Home: ${HOSTILE}` }).getAttribute('aria-pressed')).toBe('true');
    const link = within(row!).getByRole('link', { name: `Open ${HOSTILE}` });
    expect(link.getAttribute('href')).toBe('/apps/2/open');
    await userEvent.hover(link); fireEvent.focus(link); await act(async () => { await Promise.resolve(); });
    expect(document.querySelector('iframe, img')).toBeNull();
  });

  it('explains how to get an app when there is none', async () => {
    open('/apps', { 'GET /apps': () => page([]) });
    expect(await screen.findByText(/^No apps yet\. Ask for one in a new task without a file/)).toBeTruthy();
  });

  it('can be loaded again, and keeps what it has when more fails', async () => {
    const { api } = open('/apps', { 'GET /apps': () => new Failure(500, 'INTERNAL_ERROR', 'No.') });
    expect((await screen.findByRole('alert')).textContent).toMatch(/^Your apps could not be loaded\./);
    api.table['GET /apps'] = (_body, path) => (path.includes('cursor') ? new Failure(500, 'INTERNAL_ERROR', 'No.') : page([4, 3], '3'));
    await click('Try again');
    await click('Load more');
    await screen.findByRole('alert');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    api.table['GET /apps'] = (_body, path) => { expect(path).toContain('cursor=3'); return page([2, 1]); };
    await click('Try again');
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(4));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('App 2'));
  });

  it('pins once on a double click, and says why a pin was refused', async () => {
    const { api } = open('/apps', { 'GET /apps': () => page([1]), 'PUT /apps/1/pin': () => new Failure(422, 'VALIDATION_ERROR', 'At most 12 apps can be pinned.') });
    const pin = await screen.findByRole('button', { name: 'Pin to Home: App 1' });
    await api.whileUnanswered(() => userEvent.dblClick(pin));
    expect((await screen.findByRole('alert')).textContent).toBe('At most 12 apps can be pinned.');
    expect(api.calls.filter(({ method }) => method === 'PUT').map(({ body }) => body)).toEqual([{ pinned: true }]);
    expect(pin.getAttribute('aria-pressed')).toBe('false');
  });
});

describe('the page of one app', () => {
  it('puts the daily actions first, two folds, and deleting last, without starting the app', async () => {
    open('/apps/5', one({ name: HOSTILE }));
    await screen.findByRole('heading', { level: 1, name: HOSTILE });
    const main = screen.getByRole('main');
    const order = ['Open app', 'Ask for a change', 'Pin', 'Versions', 'What you saved in it', 'Delete this app'].map((text) => main.textContent!.indexOf(text));
    expect(order.every((at, index) => at >= 0 && (index === 0 || at > order[index - 1]!))).toBe(true);
    expect(filled()).toEqual(['Open app']);
    expect(document.querySelector('iframe, img, details[open]')).toBeNull();
  });

  it.each([['/apps/5'], ['/apps/5/open'], ['/apps/x'], ['/apps/x/open']])('says at %s that an app is gone', async (path) => {
    open(path, { 'GET /apps/5': () => new Failure(404, 'MINI_APP_NOT_FOUND', 'Gone.'), 'GET /apps/NaN': () => new Failure(422, 'VALIDATION_ERROR', 'No.') });
    expect(await screen.findByText(/^This app is no longer here/)).toBeTruthy();
    expect(document.querySelector('iframe')).toBeNull();
    expect(screen.getByRole('link', { name: '‹ Apps' })).toBeTruthy();
  });

  it('can be loaded again', async () => {
    const { api } = open('/apps/5', { 'GET /apps/5': () => new Failure(500, 'INTERNAL_ERROR', 'No.') });
    await screen.findByRole('alert');
    api.table['GET /apps/5'] = () => detail();
    await click('Try again');
    expect(await screen.findByRole('heading', { name: 'Chores' })).toBeTruthy();
  });

  it('asks for a change in place, says what is sent and to whom, and goes to the run', async () => {
    const { api, router } = open('/apps/5', one({}, { 'POST /apps/5/changes': () => new Failure(429, 'EXECUTION_LIMIT_REACHED', 'Too many runs.') }));
    await click('Ask for a change');
    expect(await screen.findByText(SENDING)).toBeTruthy();
    expect(filled()).toEqual(['Make this change']);
    await userEvent.type(screen.getByRole('textbox'), '  ');
    await click('Make this change');
    expect(screen.getByRole('alert').textContent).toBe('Say what should change.');
    await userEvent.type(screen.getByRole('textbox'), 'Add dates');
    await click('Make this change');
    expect(await screen.findByText('Too many runs.')).toBeTruthy();
    api.table['POST /apps/5/changes'] = () => ({ taskId: 8, executionId: 21 });
    await api.whileUnanswered(() => userEvent.dblClick(screen.getByRole('button', { name: 'Make this change' })));
    await waitFor(() => expect(router.state.location.pathname).toBe('/tasks/8/runs/21'));
    const sent = api.calls.filter(({ path }) => path === '/apps/5/changes').map(({ body }) => body);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({ request: '  Add dates', timeZone: expect.any(String) });
  });

  it('gives the focus back when the change is cancelled', async () => {
    open('/apps/5', one());
    await click('Ask for a change');
    await click('Cancel');
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Ask for a change'));
  });

  it.each([['awaiting_review', 'waits for you'], ['generating', 'is being made']] as const)('links to a change that is %s instead of offering another', async (status, words) => {
    open('/apps/5', one({ openChange: { taskId: 8, executionId: 21, status } }));
    expect(await screen.findByText(new RegExp(words))).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to the change' }).getAttribute('href')).toBe('/tasks/8/runs/21');
    expect(screen.queryByRole('button', { name: 'Ask for a change' })).toBeNull();
  });

  it('goes back to an earlier version once, and says what happens to the data', async () => {
    const { api } = open('/apps/5', one({}, { 'POST /apps/5/restore': () => detail({ version: { number: 4, summary: 's', byteSize: 1, createdAt: AT } }) }));
    await userEvent.click(await screen.findByText('Versions'));
    expect(await screen.findByText('Version 3, in use')).toBeTruthy();
    expect(screen.getByText(/Copy of version 1/)).toBeTruthy();
    expect(screen.getByText(HOSTILE)).toBeTruthy();
    const again = screen.getAllByRole('button', { name: 'Use this version again' });
    expect(again).toHaveLength(2);
    await userEvent.click(again[1]!);
    const dialog = within(screen.getByRole('alertdialog', { name: 'Use version 1 again?' }));
    expect(dialog.getByText(/What you saved in the app stays as it is\. An older version may not understand/)).toBeTruthy();
    expect(document.activeElement?.textContent).toBe('Keep version 3');
    await api.whileUnanswered(() => userEvent.dblClick(dialog.getByRole('button', { name: 'Use this version again' })));
    expect(await screen.findByText('Version 4 is now in use. It is a copy of version 1.')).toBeTruthy();
    expect(api.calls.filter(({ method }) => method === 'POST').map(({ body }) => body)).toEqual([{ versionNumber: 1, expectedCurrent: 3 }]);
  });

  it('exports and clears what was saved, and has neither without any', async () => {
    let stored = true;
    const { api } = open('/apps/5', one({}, { 'GET /apps/5': () => detail(stored ? {} : { data: { stored: false, byteSize: 0, revision: 8, updatedAt: AT } }), 'DELETE /apps/5/data': () => { stored = false; return { revision: 8, updatedAt: AT }; } }));
    await userEvent.click(await screen.findByText('What you saved in it'));
    const link = screen.getByRole('link', { name: 'Export' });
    expect([link.getAttribute('href'), link.hasAttribute('download')]).toEqual(['/api/apps/5/data/export', true]);
    await click('Clear');
    expect(screen.getByRole('alertdialog').textContent).toContain('Everything you saved in Chores is removed');
    await api.whileUnanswered(() => userEvent.dblClick(screen.getByRole('button', { name: 'Clear the data' })));
    expect(await screen.findByText('Nothing is saved in it.')).toBeTruthy();
    expect(api.calls.filter(({ method }) => method === 'DELETE').map(({ body }) => body)).toEqual([{ expectedRevision: 7 }]);
    expect(screen.queryByRole('link', { name: 'Export' })).toBeNull();
  });

  it('deletes a broken app once, after offering a copy of the data, without opening it', async () => {
    const { api, router } = open('/apps/5', one({}, { 'DELETE /apps/5': () => ({ appId: 5, versions: 3 }) }));
    await click('Delete this app');
    const dialog = within(screen.getByRole('alertdialog', { name: 'Delete Chores?' }));
    expect(dialog.getByRole('link', { name: 'Export' })).toBeTruthy();
    expect(dialog.getByText(/Conversations about it stay in History/)).toBeTruthy();
    expect(document.activeElement?.textContent).toBe('Keep app');
    await api.whileUnanswered(() => userEvent.dblClick(dialog.getByRole('button', { name: 'Delete app' })));
    await waitFor(() => expect(router.state.location.pathname).toBe('/apps'));
    expect(api.count('DELETE', '/apps/5')).toBe(1);
    expect(api.calls.some(({ path }) => path.includes('content'))).toBe(false);
  });

  it('says why an app with an open change was not deleted, and then links to the change', async () => {
    let change: AppDetail['openChange'] = null;
    open('/apps/5', one({}, { 'GET /apps/5': () => detail({ data: { stored: false, byteSize: 0, revision: 0, updatedAt: null }, openChange: change }), 'DELETE /apps/5': () => { change = { taskId: 8, executionId: 21, status: 'generating' }; return new Failure(409, 'MINI_APP_HAS_OPEN_CHANGE', 'Not finished yet.'); } }));
    await click('Delete this app');
    expect(screen.queryByRole('link', { name: 'Export' })).toBeNull();
    await click('Delete app');
    expect(await screen.findByText('Not finished yet.')).toBeTruthy();
    await click('Keep app');
    expect(await screen.findByRole('link', { name: 'Go to the change' })).toBeTruthy();
  });
});

describe('an open app', () => {
  const revisions = (): Handler => { let revision = 7; return () => ({ revision: (revision += 1), updatedAt: AT }); };
  async function start(handlers: Record<string, Handler> = {}) {
    const view = open('/apps/5/open', one({}, { 'PUT /apps/5/data': revisions(), ...handlers }));
    await screen.findByTitle('Chores');
    const port = connectApp(); frameLoads();
    return { ...view, port };
  }
  const state = () => screen.getByRole('heading', { name: 'Chores' }).nextElementSibling!.textContent;

  it('fills the page with the frame under a bar, without the navigation', async () => {
    await start();
    const frame = theFrame();
    expect([frame.getAttribute('sandbox'), frame.getAttribute('src')]).toEqual(['allow-scripts', '/api/apps/5/content']);
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.queryByText('Auto-Mate')).toBeNull();
    expect(screen.getByRole('button', { name: 'Close' }).compareDocumentPosition(frame)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('loads and saves only the app in the address, and says so', async () => {
    const { api, port } = await start();
    expect(state()).toBe('');
    await say(port, { type: 'load', id: 1 });
    await waitFor(() => expect(port.sent).toContainEqual({ type: 'load_result', id: 1, value: ['kept'] }));
    await say(port, { type: 'save', id: 2, value: ['new'] });
    await waitFor(() => expect(state()).toBe('Saved'));
    await say(port, { type: 'save', id: 3, value: 'x', appId: 6 });
    expect(api.calls.filter(({ path }) => path.endsWith('/data')).map(({ method, path, body }) => [method, path, body])).toEqual([['GET', '/apps/5/data', undefined], ['PUT', '/apps/5/data', { value: ['new'], expectedRevision: 7 }]]);
  });

  it('says that saving is off, and asks for no data, in a browser that is not listed', async () => {
    setBrowser('Brave');
    const { api, port } = await start();
    expect(state()).toBe('Not saving');
    expect(screen.getByText(APP_SAVING_OFF)).toBeTruthy();
    await say(port, { type: 'load', id: 1 }); await say(port, { type: 'save', id: 2, value: 1 });
    await waitFor(() => expect(port.sent).toEqual([{ type: 'load_result', id: 1, value: null }, { type: 'save_result', id: 2, result: { ok: false, reason: 'unavailable' } }]));
    expect(api.calls.some(({ path }) => path.endsWith('/data'))).toBe(false);
    expect(state()).toBe('Not saving');
  });

  it('stops after a conflict, and a reload starts from what is stored now', async () => {
    const { api, port } = await start({ 'PUT /apps/5/data': () => new Failure(409, 'MINI_APP_DATA_CONFLICT', 'Changed.') });
    await say(port, { type: 'save', id: 1, value: 1 });
    expect(await screen.findByText(APP_OPEN_ELSEWHERE)).toBeTruthy();
    const before = theFrame();
    await click('Reload');
    expect(theFrame()).not.toBe(before);
    expect(state()).toBe('');
    await say(connectApp(), { type: 'load', id: 1 });
    await waitFor(() => expect(api.count('GET', '/apps/5/data')).toBe(2));
  });

  it('says that the storage is full, with a way to the export', async () => {
    const { port, router } = await start({ 'PUT /apps/5/data': () => new Failure(413, 'MINI_APP_DATA_TOO_LARGE', 'Large.') });
    await say(port, { type: 'save', id: 1, value: 1 });
    expect(await screen.findByText(APP_STORAGE_FULL)).toBeTruthy();
    await click('Close and export it');
    await say(port, { type: 'flushed' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/apps/5'));
  });

  it('closes only after the last change is saved', async () => {
    const saved = deferred<{ revision: number; updatedAt: string }>();
    const { port, router } = await start({ 'PUT /apps/5/data': () => saved.promise });
    await click('Close');
    expect(port.sent).toEqual([{ type: 'flush' }]);
    await say(port, { type: 'save', id: 1, value: 'last' }); await say(port, { type: 'flushed' });
    await waitFor(() => expect(state()).toBe('Saving…'));
    expect(router.state.location.pathname).toBe('/apps/5/open');
    saved.resolve({ revision: 8, updatedAt: AT });
    await waitFor(() => expect(router.state.location.pathname).toBe('/apps/5'));
    expect(port.closed).toBe(true);
  });

  it('removes an app that opens another page, and can open it again', async () => {
    const { port } = await start();
    frameLoads();
    expect(port.closed).toBe(true);
    expect(document.querySelector('iframe')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('The app tried to open another page');
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
    await click('Open it again');
    expect(theFrame()).toBeTruthy();
  });
});

describe('the home page', () => {
  it('has a line of pinned apps that starts none, also without saved tasks', async () => {
    open('/', { 'GET /apps/pinned': () => ({ items: [{ id: 5, name: HOSTILE }, { id: 6, name: 'Tips' }] }) });
    const line = within(await screen.findByRole('navigation', { name: 'Pinned apps' }));
    expect(line.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')])).toEqual([[HOSTILE, '/apps/5/open'], ['Tips', '/apps/6/open']]);
    await userEvent.hover(line.getByRole('link', { name: 'Tips' }));
    expect(document.querySelector('iframe, img')).toBeNull();
  });
  it('has no line without a pinned app', async () => {
    const { api } = open('/', { 'GET /apps/pinned': () => ({ items: [] }) });
    await waitFor(() => expect(api.count('GET', '/apps/pinned')).toBeGreaterThan(0));
    await screen.findByRole('heading', { name: 'What can Auto-Mate do for you?' });
    expect(screen.queryByRole('navigation', { name: 'Pinned apps' })).toBeNull();
  });
  it('still works when the pinned apps could not be loaded', async () => {
    open('/', { 'GET /apps/pinned': () => new Failure(500, 'INTERNAL_ERROR', 'No.') });
    expect(await screen.findByText(/pinned apps could not be loaded/, undefined, { timeout: 4_000 })).toBeTruthy();
    expect(screen.getByText('What can Auto-Mate do for you?')).toBeTruthy();
  });
});
