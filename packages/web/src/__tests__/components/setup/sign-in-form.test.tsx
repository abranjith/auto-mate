import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SignInState } from '@automate/core';
import { SignInForm } from '../../../components/setup/sign-in-form';
import { ACME, BOLT, Failure, REFUSED, WORKS, fakeApi, renderWithClient, secretQuestion, signInState } from '../../support/fake-api';

const KEY = 'k-secret-value-123';
beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); localStorage.clear(); sessionStorage.clear(); });

/** The form over a scripted sign-in, whose state a test can move. */
function setup(options: { readonly resumed?: SignInState; readonly strict?: boolean; readonly answers?: (value: string, count: number) => SignInState | Failure; readonly first?: SignInState } = {}) {
  let current: SignInState | null = options.resumed ?? null;
  let answered = 0;
  const api = fakeApi({
    'GET /agent/sign-ins/current': () => ({ signIn: current }),
    'POST /agent/sign-ins': (body) => { current = { ...(options.first ?? signInState({ phase: 'question', question: secretQuestion() })), id: `s${api.count('POST', '/agent/sign-ins')}`, ...(body as { provider: string; method: 'api_key' }) }; return { signIn: current }; },
  });
  const move = (next: SignInState | null) => { current = next; };
  for (const id of ['s1', 's2']) {
    api.table[`POST /agent/sign-ins/${id}/answers`] = (body) => {
      answered += 1;
      const result = options.answers?.((body as { value: string }).value, answered) ?? signInState({ id, phase: 'checking' });
      if (result instanceof Failure) return result;
      current = { ...result, id };
      return { signIn: current };
    };
    api.table[`POST /agent/sign-ins/${id}/save-anyway`] = () => { current = signInState({ id, phase: 'saved', check: REFUSED }); return { signIn: current }; };
    api.table[`DELETE /agent/sign-ins/${id}`] = () => { current = signInState({ id, phase: 'cancelled' }); return { signIn: current }; };
  }
  const onDone = vi.fn();
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const view = renderWithClient(<SignInForm providers={[ACME, BOLT]} onDone={onDone} />, { strict: options.strict ?? false });
  return { api, move, onDone, user, ...view, tick: (ms = 1_100) => act(() => vi.advanceTimersByTimeAsync(ms)) };
}
type Form = ReturnType<typeof setup>;
async function enterKey({ user }: Form, key = KEY) {
  await user.click(screen.getByRole('radio', { name: 'Acme AI' }));
  await user.type(screen.getByLabelText('Key'), key);
}
/** The key leaves the field once the server has it. */
const keySent = () => waitFor(() => expect((screen.getByLabelText('Key') as HTMLInputElement).value).toBe(''));
const connect = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Connect' });

describe('choosing a service', () => {
  it('narrows the list by part of a name, keeps the text when nothing fits, and counts what is left', async () => {
    const { user } = setup();
    expect(screen.getByText('2 services')).toBeTruthy();
    const search = screen.getByLabelText('Find your AI service');
    await user.type(search, 'ACM');
    expect(screen.queryByRole('radio', { name: 'Bolt' })).toBeNull();
    expect(screen.getByText('1 service')).toBeTruthy();
    await user.type(search, 'zzz');
    expect(screen.getByText('No AI service has that in its name.')).toBeTruthy();
    expect((search as HTMLInputElement).value).toBe('ACMzzz');
  });
  it('asks how to sign in only when there is a choice, and says why it cannot connect yet', async () => {
    const form = setup();
    expect(connect().disabled).toBe(true);
    expect(screen.getByText('Choose an AI service first.').id).toBe(connect().getAttribute('aria-describedby'));
    await form.user.click(screen.getByRole('radio', { name: 'Bolt' }));
    expect(screen.queryByText('How do you want to sign in?')).toBeNull();
    expect(screen.getByText('Enter your key first.')).toBeTruthy();
    expect(screen.getByText(/A program Auto-Mate runs could read it/)).toBeTruthy();
    await form.user.click(screen.getByRole('radio', { name: 'Acme AI' }));
    expect(screen.getByText('How do you want to sign in?')).toBeTruthy();
  });
  it('clears the key when the service or the way to sign in changes', async () => {
    const form = setup();
    await enterKey(form);
    await form.user.click(screen.getByRole('radio', { name: 'Bolt' }));
    expect((screen.getByLabelText('Key') as HTMLInputElement).value).toBe('');
  });
  it('hides the key until it is asked for, and never offers to remember it', async () => {
    const form = setup();
    await enterKey(form);
    const field = screen.getByLabelText('Key') as HTMLInputElement;
    expect([field.type, field.autocomplete]).toEqual(['password', 'off']);
    await form.user.click(screen.getByRole('button', { name: 'Show what you typed' }));
    expect(field.type).toBe('text');
  });
});

describe('signing in with a key', () => {
  it('sends the key once on a double click, keeps the form while checking, and finishes', async () => {
    const form = setup();
    await enterKey(form);
    await form.api.whileUnanswered(async () => form.user.dblClick(connect()));
    await screen.findByRole('button', { name: 'Checking…' });
    expect((screen.getByRole('radio', { name: 'Acme AI' }) as HTMLInputElement).checked).toBe(true);
    expect(form.api.count('POST', '/agent/sign-ins')).toBe(1);
    expect(form.api.last('/agent/sign-ins/s1/answers')?.body).toEqual({ questionId: 'q1', value: KEY });
    await keySent();
    form.move(signInState({ phase: 'saved', check: WORKS }));
    await form.tick();
    await waitFor(() => expect(form.onDone).toHaveBeenCalledTimes(1));
  });
  it('leaves the key in no field, storage, address, or cache once it is sent', async () => {
    const form = setup();
    await enterKey(form);
    await form.user.click(connect());
    await keySent();
    const fields = [...document.querySelectorAll('input')].map(({ value }) => value);
    const caches = JSON.stringify([...form.client.getQueryCache().getAll().map(({ state }) => state), ...form.client.getMutationCache().getAll().map(({ state }) => state)]);
    for (const place of [document.body.innerHTML, fields.join(), JSON.stringify(localStorage), JSON.stringify(sessionStorage), window.location.href, caches, form.api.calls.map(({ path }) => path).join()]) expect(place).not.toContain(KEY);
  });
  it('explains a refusal, holds an empty field, and tries a new key on the same form', async () => {
    const form = setup({ answers: () => signInState({ phase: 'not_saved', check: REFUSED }) });
    await enterKey(form);
    await form.user.click(connect());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Acme AI did not accept the request. The key was not saved.');
    const describedBy = screen.getByLabelText('Enter the key again').getAttribute('aria-describedby')!.split(' ');
    expect(describedBy.map((id) => document.getElementById(id)?.textContent)).toContain('Acme AI did not accept the request. The key was not saved.');
    expect(alert.textContent).toContain('The account has no credit');
    expect(document.activeElement).toBe(alert);
    expect(alert.textContent).not.toContain('401 from the provider');
    const field = screen.getByLabelText('Enter the key again') as HTMLInputElement;
    expect(field.value).toBe('');
    await form.user.type(field, 'k-second');
    await form.user.click(connect());
    await waitFor(() => expect(form.api.last('/agent/sign-ins/s2/answers')?.body).toEqual({ questionId: 'q1', value: 'k-second' }));
    expect(screen.getByLabelText('Enter the key again')).toBeTruthy();
  });
  it("shows Pi's own message only with technical details on", async () => {
    const form = setup({ resumed: signInState({ phase: 'not_saved', check: REFUSED }) });
    await screen.findByRole('alert');
    expect(screen.queryByText('401 from the provider')).toBeNull();
    await form.user.click(screen.getByRole('switch', { name: 'Show technical details' }));
    expect(screen.getByText('401 from the provider')).toBeTruthy();
  });
  it('saves a refused key when asked to, says so, and goes on only when the person does', async () => {
    const form = setup({ resumed: signInState({ phase: 'not_saved', check: REFUSED }) });
    await form.api.whileUnanswered(async () => form.user.dblClick(await screen.findByRole('button', { name: 'Save anyway' })));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('The sign-in was saved.'));
    expect(form.api.count('POST', '/agent/sign-ins/s1/save-anyway')).toBe(1);
    expect(form.onDone).not.toHaveBeenCalled();
    await form.user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(form.onDone).toHaveBeenCalledTimes(1);
  });
  it('warns when the saved file could not be closed to other accounts', async () => {
    const form = setup({ resumed: signInState() });
    await screen.findByRole('button', { name: 'Checking…' });
    form.move(signInState({ phase: 'saved', check: WORKS, permissionsRestricted: false }));
    await form.tick();
    expect(await screen.findByText(/may be readable by others/)).toBeTruthy();
    expect(form.onDone).not.toHaveBeenCalled();
  });
  it('keeps the question open when the answer is not accepted', async () => {
    const form = setup({ answers: (_value, count) => (count === 1 ? new Failure(400, 'VALIDATION_ERROR', 'This has a line break in it.') : signInState({ phase: 'checking' })) });
    await enterKey(form);
    await form.user.click(connect());
    expect((await screen.findByRole('alert')).textContent).toBe('This has a line break in it.');
    await form.user.type(screen.getByLabelText('Enter Acme API key'), KEY);
    await form.user.click(connect());
    await screen.findByRole('button', { name: 'Checking…' });
  });
});

describe('a service with several questions', () => {
  const question = (patch: object): SignInState => signInState({ phase: 'question', question: { id: 'q', type: 'text', message: '', ...patch } as never });
  it('asks them one at a time, uses the key already entered, and offers the first option', async () => {
    const steps = [question({ id: 'b', type: 'select', message: 'Which region?', options: [{ id: 'eu', label: 'Europe' }, { id: 'us', label: '<b>US</b>', description: 'Cheaper' }] }), question({ id: 'c', type: 'secret', message: 'Secret' }), signInState({ phase: 'checking' })];
    const form = setup({ first: question({ id: 'a', message: 'Account id', placeholder: '1234' }), answers: (_value, count) => steps[count - 1]! });
    await enterKey(form);
    await form.user.click(connect());
    await form.user.type(await screen.findByLabelText('Account id'), '42');
    await form.user.click(screen.getByRole('button', { name: 'Continue' }));
    expect((await screen.findByLabelText<HTMLInputElement>('Europe')).checked).toBe(true);
    expect(screen.getByText(/<b>US<\/b>/)).toBeTruthy();
    await form.user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(form.api.calls.filter(({ path }) => path.endsWith('/answers')).map(({ body }) => body)).toEqual([{ questionId: 'a', value: '42' }, { questionId: 'b', value: 'eu' }, { questionId: 'c', value: KEY }]));
  });
  it('asks for a model only when Pi suggests none', async () => {
    const form = setup({ resumed: signInState({ phase: 'choose_model', question: { id: 'm', type: 'select', message: 'Which AI model should Auto-Mate use?', options: ACME.models } }) });
    await form.user.click(await screen.findByLabelText('Acme New'));
    await form.user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(form.api.last('/agent/sign-ins/s1/answers')?.body).toEqual({ questionId: 'm', value: 'acme-new' });
  });
  it('cancels when the person changes the service halfway', async () => {
    const form = setup({ resumed: question({ id: 'a', message: 'Account id' }) });
    await form.user.click(await screen.findByRole('button', { name: 'Change' }));
    expect(await screen.findByLabelText('Find your AI service')).toBeTruthy();
    expect(form.api.count('DELETE', '/agent/sign-ins/s1')).toBe(1);
  });
});

describe('signing in with an account', () => {
  const waiting = (patch: Partial<SignInState> = {}) => signInState({ method: 'oauth', notices: [{ type: 'auth_url', url: 'https://acme.example/login', instructions: 'Use your work account.' }], ...patch });
  it('starts without a key and shows the page to open, the time left, and no paste field', async () => {
    const form = setup({ first: waiting() });
    await form.user.click(screen.getByRole('radio', { name: 'Acme AI' }));
    await form.user.click(screen.getByRole('radio', { name: 'With your account' }));
    expect(screen.getByText(/replaces any separate sign-in saved for Acme AI/)).toBeTruthy();
    await form.user.click(screen.getByRole('button', { name: 'Continue' }));
    const link = await screen.findByRole('link', { name: 'Open sign-in page' });
    expect([link.getAttribute('href'), link.getAttribute('target'), link.getAttribute('rel')]).toEqual(['https://acme.example/login', '_blank', 'noopener noreferrer']);
    expect(screen.getByText('Waiting for you to finish. 20 minutes left.')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: "Finish signing in on the service's page" }));
    expect(screen.queryByText('Finished, but nothing happened here?')).toBeNull();
    form.move(waiting({ phase: 'saved', check: WORKS }));
    await form.tick();
    await waitFor(() => expect(form.onDone).toHaveBeenCalledTimes(1));
  });
  it('shows a code to copy, and a paste field that goes away when the browser gets through first', async () => {
    const device = { type: 'device_code' as const, userCode: 'ABCD-1234', url: 'https://acme.example/device', expiresAt: null };
    const form = setup({ resumed: waiting({ notices: [device], question: { id: 'p', type: 'manual_code', message: 'Paste' } }) });
    expect(await screen.findByText('ABCD-1234')).toBeTruthy();
    await form.user.type(screen.getByLabelText(/Paste the code/), 'https://localhost/half');
    form.move(waiting({ phase: 'checking' }));
    await form.tick();
    await waitFor(() => expect(screen.queryByLabelText(/Paste the code/)).toBeNull());
  });
  it('never links to an address that is not secure', async () => {
    setup({ resumed: waiting({ notices: [{ type: 'auth_url', url: null }] }) });
    expect(await screen.findByText(/address that is not secure/)).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });
  it('cancels and goes back to the choice', async () => {
    const form = setup({ resumed: waiting() });
    await form.user.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(await screen.findByLabelText('Find your AI service')).toBeTruthy();
  });
});

describe('following a sign-in', () => {
  it.each([
    ['expired', signInState({ phase: 'expired' }), 'The sign-in ran out of time. Nothing was saved.'],
    ['failed', signInState({ phase: 'failed', error: { code: 'CONNECTION_ERROR', message: 'The sign-in did not finish. Try again.', technicalMessage: 'port in use' } }), 'The sign-in did not finish. Try again.'],
    ['a restart', null, 'The sign-in ended because Auto-Mate was restarted. Nothing was saved. Start again.'],
  ])('says how it ended: %s', async (_name, ended, text) => {
    const form = setup({ resumed: signInState({ phase: 'question', question: secretQuestion() }) });
    await screen.findByLabelText('Enter Acme API key');
    form.move(ended);
    await form.tick();
    expect((await screen.findByRole('alert')).textContent).toContain(text);
    if (ended !== null) await form.user.click(screen.getByRole('button', { name: 'Start again' }));
    expect(screen.getByLabelText('Find your AI service')).toBeTruthy();
  });
  it('keeps the form when the server cannot be reached, and says so', async () => {
    const form = setup({ resumed: signInState({ phase: 'question', question: secretQuestion() }) });
    const field = await screen.findByLabelText<HTMLInputElement>('Enter Acme API key');
    await form.user.type(field, 'half');
    form.api.down.value = true;
    await form.tick();
    expect((await screen.findByRole('alert')).textContent).toBe('Auto-Mate is not responding. Check that it is still running.');
    expect(field.value).toBe('half');
    form.api.down.value = false;
    await form.tick();
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
  it('polls again after strict mode tears it down, and stops when the form closes', async () => {
    const form = setup({ resumed: signInState({ phase: 'question', question: secretQuestion() }), strict: true });
    await screen.findByLabelText('Enter Acme API key');
    const before = form.api.count('GET', '/agent/sign-ins/current');
    await form.tick(3_100);
    expect(form.api.count('GET', '/agent/sign-ins/current')).toBe(before + 3);
    form.unmount();
    await form.tick(3_100);
    expect(form.api.count('GET', '/agent/sign-ins/current')).toBe(before + 3);
  });
});
