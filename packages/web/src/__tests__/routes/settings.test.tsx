import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AutoMateError, PILOT_RULES, UNRESTRICTED_RUN_NOTICE, type ConnectionTestResponse } from '@automate/core';
import { messageFor } from '../../api/agent-queries';
import { ACME, BOLT, CONFIG, Failure, REFUSED, WORKS, signedIn } from '../support/fake-api';
import { connectedState, emptyState, renderApp, type AppState } from '../support/render-app';

vi.mock('../../components/runtime/runtime-panel', () => ({ RuntimePanel: () => null }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });
const button = (name: string | RegExp) => screen.findByRole<HTMLButtonElement>('button', { name });
const RESULT: ConnectionTestResponse = { ok: true, status: 'works', model: 'acme-new', provider: 'acme', durationMs: 8, eventCounts: {}, statusToolInvoked: true };

/** Open Settings and its sign-in fold. */
async function openFold(state: AppState) {
  const app = renderApp('/settings', state);
  const fold = (await screen.findByText(/^Sign-in: /)).closest('details')!;
  fold.open = true;
  return { ...app, fold: within(fold), summary: () => fold.querySelector('summary')!.textContent };
}

describe('the connection', () => {
  it.each([
    ['ready', null, 'Working. Acme AI, Acme New. Checked '],
    ['failing', 'refused', 'Not working. Acme AI, Acme New. Checked '],
  ] as const)('says in words that it is %s', async (status, problem, text) => {
    renderApp('/settings', connectedState({ readiness: { status, problem, checkedAt: '2026-01-01T10:00:00.000Z' } }));
    await waitFor(() => expect(document.body.textContent).toContain(text));
  });
  it('does not claim that it works before it was checked', async () => {
    renderApp('/settings', connectedState());
    await screen.findByText(/Not checked since Auto-Mate started/);
    expect(document.body.textContent).not.toContain('Working.');
  });
  it('tests it once on a double click, and says that it works', async () => {
    const { api } = renderApp('/settings', connectedState());
    let finish!: (value: ConnectionTestResponse) => void;
    api.table['POST /agent/test-connection'] = () => new Promise((resolve) => { finish = resolve; });
    await api.whileUnanswered(async () => userEvent.dblClick(await button('Test connection')));
    await screen.findByText(/Sending one short message with no data from your files/);
    finish(RESULT);
    await screen.findByText('The connection works.');
    expect(api.count('POST', '/agent/test-connection')).toBe(1);
  });
  it("explains a test that failed, with Pi's own message only behind the switch", async () => {
    const { api } = renderApp('/settings', connectedState());
    api.table['POST /agent/test-connection'] = () => ({ ...RESULT, ok: false, status: 'refused', technicalMessage: '401 raw' });
    await userEvent.click(await button('Test connection'));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Acme AI did not accept the request.');
    expect(document.body.textContent).not.toContain('401 raw');
    await userEvent.click(within(alert).getByRole('switch'));
    expect(within(alert).getByText('401 raw')).toBeTruthy();
  });
});

describe('changing service or model', () => {
  const twoServices = () => connectedState({ providers: [signedIn(ACME), signedIn(BOLT), { ...BOLT, id: 'other', label: 'No sign-in' }] });
  it('lists services with a sign-in, takes the suggested model, and saves once', async () => {
    const { api } = renderApp('/settings', twoServices());
    api.table['PUT /agent/config'] = (body) => ({ ...CONFIG, ...(body as object) });
    await userEvent.click(await button('Change service or model'));
    const service = screen.getByRole<HTMLSelectElement>('combobox', { name: 'AI service' });
    expect([...service.options].map(({ text }) => text)).toEqual(['Acme AI', 'Bolt']);
    expect((await button('Save')).disabled).toBe(true);
    await userEvent.selectOptions(service, 'bolt');
    expect(screen.getByLabelText<HTMLSelectElement>('AI model').value).toBe('bolt-1');
    await api.whileUnanswered(async () => userEvent.dblClick(await button('Save')));
    await waitFor(() => expect(screen.queryByRole('combobox')).toBeNull());
    expect(api.count('PUT', '/agent/config')).toBe(1);
    expect(api.last('/agent/config')).toBeTruthy();
    expect(api.calls.find(({ method }) => method === 'PUT')?.body).toEqual({ provider: 'bolt', model: 'bolt-1', thinking: 'high', auth: { mode: 'managed' } });
  });
  it('asks for a model when none is suggested, instead of taking the first', async () => {
    renderApp('/settings', connectedState({ providers: [signedIn(ACME), signedIn(BOLT, { suggestedModel: null })] }));
    await userEvent.click(await button('Change service or model'));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'AI service' }), 'bolt');
    expect(screen.getByLabelText<HTMLSelectElement>('AI model').selectedOptions[0]!.text).toBe('Choose one');
    expect((await button('Save')).disabled).toBe(true);
  });
  it('keeps the form and explains when saving fails', async () => {
    const { api } = renderApp('/settings', twoServices());
    api.table['PUT /agent/config'] = () => new Failure(400, 'VALIDATION_ERROR', 'That model does not exist.');
    await userEvent.click(await button('Change service or model'));
    await userEvent.selectOptions(screen.getByLabelText('AI model'), 'acme-old');
    await userEvent.click(await button('Save'));
    expect((await screen.findByRole('alert')).textContent).toBe('That model does not exist.');
    expect(screen.getByLabelText<HTMLSelectElement>('AI model').value).toBe('acme-old');
  });
  it('opens the sign-in form for another service, or when nothing is connected', async () => {
    renderApp('/settings', connectedState());
    await userEvent.click(await button('Change service or model'));
    await userEvent.click(await button('Sign in to another AI service'));
    expect(await screen.findByLabelText('Find your AI service')).toBeTruthy();
    cleanup();
    renderApp('/settings', emptyState());
    await screen.findByText('No AI service is connected.');
    expect((await button('Test connection')).disabled).toBe(true);
    await userEvent.click(await button('Connect an AI service'));
    expect(await screen.findByLabelText('Find your AI service')).toBeTruthy();
  });
});

describe('which sign-in is used', () => {
  const withPersonal = (patch: Partial<AppState> = {}) => connectedState({ personal: { found: true, providers: [{ id: 'acme', label: 'Acme AI' }] }, ...patch });
  it('names both sides, and keeps Remove and Replace to the separate one', async () => {
    const { fold, summary } = await openFold(withPersonal());
    expect(summary()).toBe('Sign-in: a separate one for Auto-Mate');
    await fold.findByText(/Your Pi sign-in, for Acme AI\./);
    expect(fold.getByRole('button', { name: 'Remove' })).toBeTruthy();
    cleanup();
    const pi = await openFold(withPersonal({ config: { ...CONFIG, auth: { mode: 'personal-pi' } }, providers: [signedIn(ACME, { credentialSource: 'personal-pi' })] }));
    expect(pi.summary()).toBe('Sign-in: what Pi already has');
    expect(pi.fold.queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(pi.fold.queryByRole('button', { name: 'Replace' })).toBeNull();
  });
  it('switches to the Pi sign-in once, and shows a problem with it', async () => {
    const state = withPersonal();
    const { api, fold, summary } = await openFold(state);
    api.table['POST /agent/use-personal-sign-in'] = () => { state.config = { ...CONFIG, auth: { mode: 'personal-pi' } }; return { outcome: 'used', providers: [], provider: 'acme', check: REFUSED }; };
    await userEvent.click(fold.getByRole('radio', { name: /What Pi already has/ }));
    await api.whileUnanswered(async () => userEvent.dblClick(fold.getByRole('button', { name: 'Use this sign-in' })));
    expect((await screen.findByRole('alert')).textContent).toContain('Acme AI did not accept the request.');
    await waitFor(() => expect(summary()).toBe('Sign-in: what Pi already has'));
    expect(api.count('POST', '/agent/use-personal-sign-in')).toBe(1);
  });
  it('says when Pi has nothing, and leaves everything as it was', async () => {
    const { api, fold, summary } = await openFold(connectedState());
    api.table['POST /agent/use-personal-sign-in'] = () => ({ outcome: 'choose_provider', providers: [], provider: null, check: null });
    await userEvent.click(fold.getByRole('radio', { name: /What Pi already has/ }));
    await userEvent.click(fold.getByRole('button', { name: 'Use this sign-in' }));
    await fold.findByText('Pi has no sign-in on this computer, so nothing changed.');
    expect(summary()).toBe('Sign-in: a separate one for Auto-Mate');
  });
  it('leads to signing in when there is no separate one yet', async () => {
    const { api, fold } = await openFold(connectedState({ config: { ...CONFIG, auth: { mode: 'personal-pi' } }, providers: [signedIn(ACME, { credentialSource: 'personal-pi' })] }));
    api.table['POST /agent/use-separate-sign-in'] = () => ({ outcome: 'choose_provider', providers: [], provider: null, check: WORKS });
    await userEvent.click(fold.getByRole('radio', { name: /A separate sign-in/ }));
    await userEvent.click(fold.getByRole('button', { name: 'Use this sign-in' }));
    await userEvent.click(await fold.findByRole('button', { name: 'Sign in to an AI service' }));
    expect(await screen.findByLabelText('Find your AI service')).toBeTruthy();
  });
  it('asks before it removes, says what still works, and removes once', async () => {
    const state = connectedState({ providers: [signedIn(ACME, { alsoInEnvironment: true })] });
    const { api, fold } = await openFold(state);
    expect(fold.getByText(/There is also a key for Acme AI set up on this computer/)).toBeTruthy();
    api.table['DELETE /agent/credentials/acme'] = () => { state.providers = [signedIn(ACME, { credentialSource: 'environment', credentialLabel: 'ACME_API_KEY' })]; return { removed: true, remainingSource: 'environment' }; };
    await userEvent.click(fold.getByRole('button', { name: 'Remove' }));
    expect(fold.getByText(/The key set up on this computer is used instead/)).toBeTruthy();
    expect(document.activeElement).toBe(fold.getByRole('button', { name: 'Keep it' }));
    expect(api.count('DELETE', '/agent/credentials/acme')).toBe(0);
    await api.whileUnanswered(async () => userEvent.dblClick(fold.getByRole('button', { name: 'Remove sign-in' })));
    await waitFor(() => expect(fold.queryByRole('button', { name: 'Remove' })).toBeNull());
    expect(api.count('DELETE', '/agent/credentials/acme')).toBe(1);
  });
  it('drops what the last switch said about a sign-in once it is removed', async () => {
    const state = connectedState({ config: { ...CONFIG, auth: { mode: 'personal-pi' } } });
    const { api, fold } = await openFold(state);
    api.table['POST /agent/use-separate-sign-in'] = () => { state.config = CONFIG; return { outcome: 'used', providers: [], provider: 'acme', check: REFUSED }; };
    api.table['DELETE /agent/credentials/acme'] = () => { state.config = null; state.providers = [ACME]; return { removed: true, remainingSource: null }; };
    await userEvent.click(fold.getByRole('radio', { name: /A separate sign-in/ }));
    await userEvent.click(fold.getByRole('button', { name: 'Use this sign-in' }));
    await fold.findByText('Acme AI did not accept the request.');
    await userEvent.click(fold.getByRole('button', { name: 'Remove' }));
    await userEvent.click(fold.getByRole('button', { name: 'Remove sign-in' }));
    await waitFor(() => expect(fold.queryByText(/did not accept the request/)).toBeNull());
    expect(fold.queryByRole('button', { name: 'Use this sign-in' })).toBeNull();
  });
  it('saves another place for the Pi sign-in', async () => {
    const { api, fold } = await openFold(connectedState());
    api.table['PUT /agent/config'] = () => new Failure(400, 'VALIDATION_ERROR', 'That file does not exist.');
    await userEvent.type(fold.getByLabelText(/Where Pi keeps its sign-in/), ' /pi/auth.json ');
    await userEvent.click(fold.getByRole('button', { name: 'Use' }));
    expect((await screen.findByRole('alert')).textContent).toBe('That file does not exist.');
    expect(api.calls.find(({ method }) => method === 'PUT')?.body).toMatchObject({ auth: { mode: 'personal-pi', authPath: '/pi/auth.json' } });
  });
});

describe('the rest of the page', () => {
  it('keeps what runs here in its fold, even after the first-use notice was dismissed', async () => {
    localStorage.setItem('automate.unrestrictedRunNoticeSeen', '1');
    renderApp('/settings', connectedState());
    const fold = (await screen.findByText('What runs on your computer')).closest('details')!;
    expect(fold.open).toBe(false);
    expect(fold.textContent).toContain(UNRESTRICTED_RUN_NOTICE);
    for (const rule of PILOT_RULES) expect(fold.textContent).toContain(rule);
  });
  it('opens setup again, and shows exact names only with technical details on', async () => {
    renderApp('/settings', connectedState({ providers: [signedIn(ACME, { credentialSource: 'environment', credentialLabel: 'ACME_API_KEY' })] }));
    expect((await screen.findByRole('link', { name: 'Open setup again' })).getAttribute('href')).toBe('/setup');
    expect(document.body.textContent).not.toContain('ACME_API_KEY');
    await userEvent.click(screen.getByRole('switch', { name: 'Show technical details' }));
    expect(screen.getByText(/ACME_API_KEY/).textContent).toContain('Model: acme-new');
  });
  it('shows the database version only with technical details on, also before a service is connected', async () => {
    renderApp('/settings', emptyState());
    await screen.findByText('Open setup again');
    expect(document.body.textContent).not.toContain('Database version');
    await userEvent.click(screen.getByRole('switch', { name: 'Show technical details' }));
    expect(await screen.findByText(/Database version: 7/)).toBeTruthy();
  });
  it('offers three appearances and applies a choice at once', async () => {
    renderApp('/settings', connectedState());
    const choice = (name: string) => screen.findByRole<HTMLInputElement>('radio', { name });
    expect((await choice('Match this computer')).checked).toBe(true);
    await userEvent.click(await choice('Dark'));
    expect(document.documentElement.dataset.theme).toBe('dark');
    await userEvent.click(await choice('Match this computer'));
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });
  it('explains a server that cannot be reached instead of a blank page', async () => {
    const { api, client } = renderApp('/settings', connectedState());
    await screen.findByText('Open setup again');
    api.down.value = true;
    await client.resetQueries({ queryKey: ['agent', 'config'] });
    expect((await screen.findByRole('alert')).textContent).toBe('Auto-Mate is not responding. Check that it is still running.');
  });
});

describe('messageFor', () => {
  it('uses the typed message, a short raw one, and otherwise a generic line', () => {
    expect(messageFor(new AutoMateError('VALIDATION_ERROR', 'Pick a model.'))).toBe('Pick a model.');
    expect(messageFor('nonsense')).toBe('Something went wrong. Check the server log for details.');
    expect(messageFor(new Error('x'.repeat(5000)))).toBe('Something went wrong. Check the server log for details.');
  });
});
