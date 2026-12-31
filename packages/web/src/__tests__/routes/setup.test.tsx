import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SAMPLE_ROW_COUNT, SAMPLES } from '@automate/core';
import sampleText from '../../components/setup/potholes-sent.txt?raw';
import { ACME, BOLT, CONFIG, Failure, REFUSED, WORKS, setupState, signInState, signedIn, secretQuestion } from '../support/fake-api';
import { connectedState, emptyState, readyRuntime, renderApp } from '../support/render-app';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });
const PERSONAL = { found: true, providers: [{ id: 'acme', label: 'Acme AI' }, { id: 'bolt', label: 'Bolt' }] };
const heading = (name: string | RegExp) => screen.findByRole('heading', { name });
const button = (name: string) => screen.findByRole<HTMLButtonElement>('button', { name });

describe('opening the app', () => {
  it('opens setup on a new installation, once, and hides the places to go', async () => {
    const { router, events, api } = renderApp('/', emptyState(), { strict: true });
    await heading('Set up Auto-Mate');
    expect(router.state.location.pathname).toBe('/setup');
    expect(await screen.findByText('Step 1 of 3')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'History' })).toBeNull();
    await waitFor(() => expect(events()).toEqual(['started']));
    expect(api.count('GET', '/setup')).toBeLessThan(4);
  });
  it.each([
    ['setup is finished', connectedState(), undefined],
    ['the answer cannot be read', emptyState(), new Failure(500, 'INTERNAL_ERROR', 'no')],
  ])('opens Home when %s', async (_name, state, failure) => {
    const { router } = renderApp('/', state, failure ? { handlers: { 'GET /setup': () => failure } } : {});
    await heading('Home');
    expect(router.state.location.pathname).toBe('/');
  });
  it('never redirects another page', async () => {
    const { router } = renderApp('/settings', emptyState());
    await heading('Settings');
    expect(router.state.location.pathname).toBe('/settings');
  });
  it('skips to New task, says how to come back, and opens Home afterwards', async () => {
    const { api, router, events } = renderApp('/', emptyState());
    await screen.findByText('You can open setup again from Settings.');
    await api.whileUnanswered(async () => userEvent.dblClick(await button('Skip for now')));
    await heading('New task');
    expect(await screen.findByText('No AI service is connected.')).toBeTruthy();
    expect(events()).toEqual(['started', 'dismissed']);
    await router.navigate({ to: '/history' });
    await router.navigate({ to: '/' });
    await heading('Home');
  });
  it('stays in setup and says so when skipping could not be saved', async () => {
    const { api, router } = renderApp('/setup', emptyState());
    const skip = await button('Skip for now');
    api.table['POST /setup/events'] = () => new Failure(500, 'INTERNAL_ERROR', 'It could not be saved.');
    await userEvent.click(skip);
    expect((await screen.findByText('It could not be saved.')).getAttribute('role')).toBe('alert');
    expect(router.state.location.pathname).toBe('/setup');
  });
});

describe('step 1, connecting', () => {
  it('checks what an environment variable supplies by itself, once, and goes on', async () => {
    const state = emptyState({ config: CONFIG, providers: [signedIn(ACME, { credentialSource: 'environment' }), BOLT] });
    const { api, events } = renderApp('/setup', state, { strict: true });
    api.table['POST /agent/check'] = () => WORKS;
    const next = await heading('What is sent to Acme AI');
    expect(api.count('POST', '/agent/check')).toBe(1);
    expect(events()).toContain('provider_confirmed');
    expect(document.activeElement).toBe(next);
    expect(screen.getByText('Connected to Acme AI, Acme New')).toBeTruthy();
    expect(screen.getByText('Step 2 of 3')).toBeTruthy();
  });
  it('explains a check that fails, and lets the person go on or connect another way', async () => {
    const state = emptyState({ config: CONFIG, providers: [signedIn(ACME, { credentialSource: 'environment' }), BOLT], personal: PERSONAL });
    const { api } = renderApp('/setup', state);
    api.table['POST /agent/check'] = () => REFUSED;
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Acme AI did not accept the request.');
    expect(alert.textContent).not.toContain('saved');
    expect(await button('Check again')).toBeTruthy();
    expect(await button('Use my Pi sign-in')).toBeTruthy();
    expect(await button('Use a separate sign-in for Auto-Mate')).toBeTruthy();
    await userEvent.click(await button('Continue anyway'));
    await heading('What is sent to Acme AI');
  });
  it('waits for a press when the sign-in is not from an environment variable', async () => {
    const { api } = renderApp('/setup', emptyState({ config: CONFIG, providers: [signedIn(ACME)] }));
    api.table['POST /agent/check'] = () => WORKS;
    const check = await button('Check and use it');
    expect(api.count('POST', '/agent/check')).toBe(0);
    await api.whileUnanswered(async () => userEvent.dblClick(check));
    await heading('What is sent to Acme AI');
    expect(api.count('POST', '/agent/check')).toBe(1);
  });
  it('offers the Pi sign-in first, asks which service, then which model, and uses it', async () => {
    const state = emptyState({ personal: PERSONAL });
    const { api } = renderApp('/setup', state);
    const used = { outcome: 'used', providers: [], provider: 'acme', check: WORKS };
    api.table['POST /agent/use-personal-sign-in'] = (body) => {
      const { provider, model } = body as { provider?: string; model?: string };
      if (!provider) return { outcome: 'choose_provider', providers: PERSONAL.providers, provider: null, check: null };
      if (!model) return { outcome: 'choose_model', providers: [], provider, check: null };
      Object.assign(state, { config: CONFIG, providers: [signedIn(ACME, { credentialSource: 'personal-pi' }), BOLT] });
      return used;
    };
    await heading('You already use Pi on this computer');
    expect(screen.getByText(/Found: Acme AI and Bolt\./)).toBeTruthy();
    await api.whileUnanswered(async () => userEvent.dblClick(await button('Use my Pi sign-in')));
    await userEvent.click(await screen.findByRole('radio', { name: 'Acme AI' }));
    await userEvent.click(await button('Use this one'));
    await userEvent.click(await screen.findByRole('radio', { name: 'Acme New' }));
    await userEvent.click(await button('Use this one'));
    await heading('What is sent to Acme AI');
    expect(api.calls.filter(({ path }) => path === '/agent/use-personal-sign-in').map(({ body }) => body)).toEqual([{}, { provider: 'acme' }, { provider: 'acme', model: 'acme-new' }]);
  });
  it('shows the form directly when nothing is there, and there is a way back to Pi when there is', async () => {
    const { unmount } = renderApp('/setup', emptyState());
    await heading('Connect an AI service');
    expect(await screen.findByLabelText('Find your AI service')).toBeTruthy();
    expect(screen.queryByText('Use my Pi sign-in instead')).toBeNull();
    unmount();
    renderApp('/setup', emptyState({ personal: PERSONAL }));
    await userEvent.click(await button('Use a separate sign-in for Auto-Mate'));
    await userEvent.click(await button('Use my Pi sign-in instead'));
    await heading('You already use Pi on this computer');
  });
  it('goes on by itself once a key works', async () => {
    const state = emptyState();
    const { api } = renderApp('/setup', state);
    api.table['POST /agent/sign-ins'] = () => ({ signIn: signInState({ phase: 'question', question: secretQuestion() }) });
    api.table['POST /agent/sign-ins/s1/answers'] = () => { Object.assign(state, { config: CONFIG, providers: [signedIn(ACME), BOLT] }); return { signIn: signInState({ phase: 'saved', check: WORKS }) }; };
    await userEvent.click(await screen.findByRole('radio', { name: 'Acme AI' }));
    await userEvent.type(screen.getByLabelText('Key'), 'k');
    await userEvent.click(await button('Connect'));
    await heading('What is sent to Acme AI');
  });
  it('keeps the connection and offers to try again when the step could not be recorded', async () => {
    const { api } = renderApp('/setup', emptyState({ config: CONFIG, providers: [signedIn(ACME)] }));
    api.table['POST /agent/check'] = () => WORKS;
    const check = await button('Check and use it');
    const record = api.table['POST /setup/events']!;
    api.table['POST /setup/events'] = () => new Failure(500, 'INTERNAL_ERROR', 'It could not be saved.');
    await userEvent.click(check);
    await screen.findByText('It could not be saved.');
    api.table['POST /setup/events'] = record;
    await userEvent.click(await button('Try again'));
    await heading('What is sent to Acme AI');
    expect(api.count('POST', '/agent/check')).toBe(1);
  });
  it('explains when the list of services cannot be read', async () => {
    let broken = true;
    renderApp('/setup', emptyState(), { handlers: { 'GET /agent/providers': () => (broken ? new Failure(500, 'INTERNAL_ERROR', 'The list could not be read.') : { providers: [ACME, BOLT] }) } });
    await screen.findByText('The list could not be read.');
    broken = false;
    await userEvent.click(await button('Try again'));
    expect(await screen.findByLabelText('Find your AI service')).toBeTruthy();
  });
});

describe('step 2, what is sent', () => {
  const atStep2 = () => connectedState({ setup: setupState({ connect: true }) });
  it('names every kind of information in the real text, and the row limit in force', async () => {
    renderApp('/setup', atStep2());
    const sent = (await heading('Sent')).parentElement!;
    const words = sent.textContent!;
    expect(words).toContain(`up to ${SAMPLE_ROW_COUNT} example rows`);
    const KINDS: readonly (readonly [RegExp, string])[] = [
      [/^File \d+: /m, 'its name'], [/size: \d+ bytes/, 'size'], [/^Column \d+: /m, 'column names'], [/type=/, 'types'], [/stats=|distinct=/, 'summary figures'], [/sample|example/i, 'example rows'],
    ];
    for (const [inText, onPage] of KINDS) { expect(sampleText).toMatch(inText); expect(words).toContain(onPage); }
    expect(document.querySelector('pre')?.textContent).toBe(sampleText);
    expect(screen.getByText('The whole file.')).toBeTruthy();
    expect(screen.getByText(/can include real values from your file/)).toBeTruthy();
  });
  it('goes on only after Got it is saved, and does not show the first-use notice again', async () => {
    const { api, events } = renderApp('/setup', atStep2());
    const confirm = await button('Got it');
    const record = api.table['POST /setup/events']!;
    api.table['POST /setup/events'] = () => new Failure(500, 'INTERNAL_ERROR', 'It could not be saved.');
    await userEvent.click(confirm);
    await screen.findByText('It could not be saved.');
    expect(screen.getByText('Step 2 of 3')).toBeTruthy();
    api.table['POST /setup/events'] = record;
    await api.whileUnanswered(async () => userEvent.dblClick(await button('Try again')));
    await heading('Try a sample');
    expect(events().filter((event) => event === 'disclosure_seen')).toHaveLength(2);
    expect(localStorage.getItem('automate.unrestrictedRunNoticeSeen')).toBe('1');
  });
});

describe('step 3, a sample', () => {
  const atStep3 = (patch = {}) => connectedState({ setup: setupState({ connect: true, what_is_sent: true }), ...patch });
  const uploaded = vi.fn();
  /** Uploads go through XMLHttpRequest, which is not what these tests are about. */
  class FakeUpload { upload = {}; open = vi.fn(); setRequestHeader = vi.fn(); abort = vi.fn(); addEventListener = vi.fn(); send = uploaded; }
  it('puts the file and its request on New task, and does not start it', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeUpload);
    const { api, router } = renderApp('/setup', atStep3());
    const plain = fetch;
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => (url.startsWith('/samples/') ? Promise.resolve(new Response('a,b\n1,2')) : plain(url, init))));
    await screen.findByText('Python is ready.');
    expect(screen.getByText(/The waiting list should have 9 reports/)).toBeTruthy();
    await api.whileUnanswered(async () => userEvent.dblClick(await button('Try this sample')));
    await heading('New task');
    expect(router.state.location.pathname).toBe('/new');
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(SAMPLES[0]!.request);
    expect(screen.getAllByText('potholes.csv')).toHaveLength(1);
    expect(api.calls.some(({ method, path }) => method === 'POST' && path.startsWith('/tasks'))).toBe(false);
    // Setup is not finished yet, but emptying the draft here must not send the person back to it.
    await userEvent.clear(screen.getByRole('textbox'));
    await userEvent.click(screen.getByRole('button', { name: 'Remove potholes.csv' }));
    expect(router.state.location.pathname).toBe('/new');
  });
  it('says so when the sample cannot be loaded', async () => {
    renderApp('/setup', atStep3());
    await screen.findByText('Python is ready.');
    await userEvent.click(await button('Try this sample'));
    expect((await screen.findByText('The sample could not be loaded. Try again.')).getAttribute('role')).toBe('alert');
  });
  it("asks before it replaces the person's own draft", async () => {
    const { router } = renderApp('/new', atStep3({ setup: setupState({ connect: true, what_is_sent: true }, { showOnOpen: false }) }));
    await userEvent.type(await screen.findByRole('textbox'), 'mine');
    await userEvent.click(screen.getByRole('link', { name: 'No file handy? Try a sample' }));
    await screen.findByText('Python is ready.');
    await userEvent.click(await button('Try this sample'));
    await userEvent.click(await button('Keep mine'));
    await router.navigate({ to: '/new' });
    expect((await screen.findByRole<HTMLTextAreaElement>('textbox')).value).toBe('mine');
  });
  it('holds the button back while Python is prepared, and prepares it again after a failure', async () => {
    const state = atStep3({ runtime: readyRuntime(false) });
    const { api, client } = renderApp('/setup', state);
    const start = await button('Try this sample');
    expect(start.disabled).toBe(true);
    expect(document.getElementById(start.getAttribute('aria-describedby')!)?.textContent).toContain('Getting Python ready');
    state.runtime = { ...readyRuntime(false), script: { ready: false, reason: 'x', environment: { kind: 'script', status: 'failed', pythonVersion: '3', uvVersion: '1', fingerprint: null, lockDigest: 'd', packageCount: 0, packages: [], preparedAt: null, failureReason: 'x' } } };
    await client.invalidateQueries({ queryKey: ['runtime'] });
    await screen.findByText(/Python could not be made ready/);
    api.table['POST /runtime/prepare'] = (body) => { state.runtime = readyRuntime(); return { kind: (body as { kind: string }).kind, readiness: { ready: true, environment: null, reason: null } }; };
    await api.whileUnanswered(async () => userEvent.dblClick(await button('Try again')));
    await screen.findByText('Python is ready.');
    expect(api.calls.filter(({ path }) => path === '/runtime/prepare').map(({ body }) => body)).toEqual([{ kind: 'script' }, { kind: 'verify' }]);
  });
  it('can be finished without a sample, and links to one under way', async () => {
    const setup = setupState({ connect: true, what_is_sent: true }, { sampleTask: { taskId: 4, executionId: 6, status: 'executing' } });
    const { api, events } = renderApp('/setup', atStep3({ setup }));
    expect((await screen.findByRole('link', { name: 'Open it' })).getAttribute('href')).toBe('/tasks/4');
    expect(screen.getByText(/You have a sample under way/)).toBeTruthy();
    await api.whileUnanswered(async () => userEvent.dblClick(await button('Finish without a sample')));
    await heading('New task');
    expect(events().filter((event) => event === 'finished')).toHaveLength(1);
  });
});

describe('coming back to setup', () => {
  it('shows a finished setup with no step open, and opens the one that is chosen', async () => {
    const { events } = renderApp('/setup', connectedState());
    await heading("You're ready");
    expect(screen.queryByText('Skip for now')).toBeNull();
    await userEvent.click(await button('Read again'));
    expect(document.activeElement).toBe(await heading('What is sent to Acme AI'));
    expect(screen.queryByText("You've seen what is sent and what runs here")).toBeNull();
    expect(screen.getByText('Connected to Acme AI, Acme New')).toBeTruthy();
    expect(events()).toEqual(['started']);
  });
  it('changes a working connection through the form, not by checking the old one', async () => {
    renderApp('/setup', connectedState());
    await userEvent.click(await button('Change'));
    expect(await screen.findByLabelText('Find your AI service')).toBeTruthy();
  });
  it('leads to step 1 first when another step is asked for without a connection', async () => {
    renderApp('/setup?step=sample', emptyState());
    await heading('Connect an AI service');
    expect(within(screen.getByRole('region', { name: 'This step' })).queryByText('Try a sample')).toBeNull();
  });
  it('ignores an unknown step in the address', async () => {
    renderApp('/setup?step=nonsense', connectedState());
    await heading("You're ready");
  });

  it('explains when setup cannot be read, and leaves a way out', async () => {
    // Recording the visit answers with the state too, so both have to fail.
    const broken = () => new Failure(500, 'INTERNAL_ERROR', 'Setup could not be read.');
    renderApp('/setup', connectedState(), { handlers: { 'GET /setup': broken, 'POST /setup/events': broken } });
    await screen.findByText('Setup could not be read.');
    expect(screen.getByRole('link', { name: 'Go to New task' })).toBeTruthy();
  });
});
