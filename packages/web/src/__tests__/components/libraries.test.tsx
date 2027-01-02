// FEAT-123 TASK-008: the library question, its record, the approval, and Settings.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ADDED_LIBRARY_NOTE, LIBRARY_LOOKUP_NOTE, LIBRARY_POWER_NOTE, NO_ACCESS_BUT_LIBRARIES, NO_ACCESS_SENTENCE, type Clarification, type ClarificationQuestion, type ConversationEvent } from '@automate/core';
import { ClarificationCard } from '../../components/conversation/clarification-card';
import { ConversationView } from '../../components/conversation/conversation-view';
import { addingLibrary } from '../../components/generation/generation-progress';
import { AccessList } from '../../components/verification/access-list';
import { connectedState, renderApp } from '../support/render-app';

vi.mock('../../components/runtime/runtime-panel', () => ({ RuntimePanel: () => null }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });

const question = (id: number, name: string, over: Partial<ClarificationQuestion> = {}): ClarificationQuestion => ({
  id, position: id, findingKey: `library:1:new:${name}`, impact: 'meaning', promptText: `The AI wants to add ${name}`, rationale: '<b>Prices</b>', options: [{ value: 'add', label: 'Add it' }, { value: 'skip', label: "Don't add it" }], proposedDefault: 'skip', answer: null, answerSource: null, answerKind: null, followUpOfQuestionId: null, answeredAt: null,
  library: { name, version: '1.9.0', moved: false, others: 12, checks: [{ check: 'known_problems', tone: 'ok', text: 'No known security problems.' }, { check: 'origin', tone: 'note', text: 'PyPI has no record of where it was built.' }] }, ...over,
});
const batch = (questions: ClarificationQuestion[], over: Partial<Clarification> = {}): Clarification => ({ id: 7, executionId: 2, source: 'agent', callId: 'c', status: 'pending', declineReason: null, askedAt: 'now', settledAt: null, questions, ...over });

describe('the library question', () => {
  it('says what was checked, what agreeing means, and whose words the reason is', () => {
    const { container } = render(<ClarificationCard clarification={batch([question(3, 'yfinance')])} onAnswer={vi.fn()} />);
    expect(container.textContent).toContain('The AI wants to add yfinance 1.9.0');
    expect(container.textContent).toContain('The AI’s reason: “<b>Prices</b>”');
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['OK No known security problems.', 'Note PyPI has no record of where it was built.']);
    for (const text of ['12 other libraries come with it.', LIBRARY_POWER_NOTE]) expect(screen.getByText(text)).toBeTruthy();
    expect(container.textContent).toContain(`you won’t be asked about yfinance again. ${LIBRARY_LOOKUP_NOTE}`);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it.each([['Add it', 'add'], ['Don’t add it', 'skip']])('sends "%s" once on a double click', async (label, value) => {
    const onAnswer = vi.fn(() => new Promise<Clarification>(() => undefined));
    render(<ClarificationCard clarification={batch([question(3, 'yfinance')])} onAnswer={onAnswer} />);
    await userEvent.dblClick(screen.getByRole('button', { name: label }));
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith(7, { answers: [{ questionId: 3, value }] });
  });

  it('allows another try after an error', async () => {
    const onAnswer = vi.fn().mockRejectedValueOnce(new Error('No connection.')).mockResolvedValue(batch([]));
    render(<ClarificationCard clarification={batch([question(3, 'yfinance')])} onAnswer={onAnswer} />);
    await userEvent.click(screen.getByRole('button', { name: 'Add it' }));
    expect((await screen.findByRole('alert')).textContent).toBe('No connection.');
    await userEvent.click(screen.getByRole('button', { name: 'Add it' }));
    expect(onAnswer).toHaveBeenCalledTimes(2);
  });

  it('takes one choice for each of several libraries', async () => {
    const onAnswer = vi.fn().mockResolvedValue(batch([]));
    render(<ClarificationCard clarification={batch([question(3, 'yfinance'), question(4, 'ta')])} onAnswer={onAnswer} />);
    const go = screen.getByRole<HTMLButtonElement>('button', { name: 'Continue' });
    await userEvent.click(screen.getAllByRole('radio', { name: 'Add it' })[0]!);
    expect(go.disabled).toBe(true);
    await userEvent.click(screen.getAllByRole('radio', { name: "Don't add it" })[1]!);
    await userEvent.click(go);
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(7, { answers: [{ questionId: 3, value: 'add' }, { questionId: 4, value: 'skip' }] }));
  });

  it('says why it asks again about a library that moved', () => {
    const moved = question(3, 'yfinance');
    render(<ClarificationCard clarification={batch([{ ...moved, library: { ...moved.library!, moved: true } }])} onAnswer={vi.fn()} />);
    expect(screen.getByText(/now comes from somewhere else/)).toBeTruthy();
  });

  it.each([['answered', 'add', 'You chose to add it.'], ['answered', 'skip', 'You chose not to add it.'], ['cancelled', null, 'This was not answered.']] as const)('records a question that was %s with %s', (status, answer, text) => {
    const { container } = render(<ClarificationCard clarification={batch([question(3, 'yfinance', { answer, library: undefined })], { status })} />);
    expect(container.textContent).toBe(`The AI wanted to add yfinance. ${text}`);
  });
});

describe('the approval', () => {
  const libraries = { requested: [{ name: 'yfinance', version: '1.9.0' }], others: 1 };
  it('names each added library and what the app cannot see', () => {
    render(<AccessList access={[]} libraries={libraries} />);
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([`yfinance 1.9.0: ${ADDED_LIBRARY_NOTE}`, '1 other library comes with it.']);
    expect(screen.getByText(NO_ACCESS_BUT_LIBRARIES)).toBeTruthy();
    expect(screen.queryByText(NO_ACCESS_SENTENCE)).toBeNull();
  });
  it('still says when the rest was not recorded', () => {
    render(<AccessList access={null} libraries={libraries} />);
    expect(screen.getByText(/was not recorded/)).toBeTruthy();
  });
});

describe('the steps', () => {
  const step = (seq: number, over: object) => ({ seq, type: 'library_step', libraries: ['yfinance'], reason: null, at: 'now', ...over }) as unknown as ConversationEvent;
  it('shows a refusal and its reason without technical details', () => {
    render(<ConversationView events={[step(1, { step: 'refused', reason: 'Too new.' })]} />);
    expect(screen.getByText('Did not add yfinance. Too new.')).toBeTruthy();
  });
  it('shows progress only while a library is being added', () => {
    expect(addingLibrary([step(1, { step: 'adding' })])).toBe('Adding yfinance…');
    expect(addingLibrary([step(1, { step: 'adding' }), step(2, { step: 'added' })])).toBeNull();
    expect(addingLibrary([])).toBeNull();
  });
});

describe('Settings', () => {
  const entry = { name: 'yfinance', origin: 'github.com/ranaroussi/yfinance', allowedAt: '2027-01-01T12:00:00.000Z' };
  it('lists what was added and removes one on one request', async () => {
    const { api } = renderApp('/settings', connectedState());
    api.table['GET /libraries'] = () => ({ libraries: [entry] });
    api.table['DELETE /libraries/yfinance'] = () => ({ libraries: [] });
    const remove = await screen.findByRole('button', { name: 'Remove yfinance' });
    expect(document.body.textContent).toContain('Added 1 January 2027, built from github.com/ranaroussi/yfinance');
    await userEvent.dblClick(remove);
    await screen.findByText(/None yet/);
    expect(api.count('DELETE', '/libraries/yfinance')).toBe(1);
  });
});
