import { useRef, useState } from 'react';
import { ADD_LIBRARY, LIBRARY_LOOKUP_NOTE, LIBRARY_POWER_NOTE, SKIP_LIBRARY, describeOtherLibraries, parseLibraryQuestionKey, type Clarification, type ClarificationQuestion } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { UntrustedText } from '../shared/untrusted-text';

type Choice = typeof ADD_LIBRARY | typeof SKIP_LIBRARY;
const nameOf = (question: ClarificationQuestion) => question.library?.name ?? parseLibraryQuestionKey(question.findingKey)?.name ?? 'a library';

/** What the app checked about one library, and what agreeing means. */
function Facts({ question }: { question: ClarificationQuestion }) {
  const { library } = question;
  return <>
    {library?.moved ? <p className={ds.noteWarning}>You allowed this library before. It now comes from somewhere else, so Auto-Mate is asking again.</p> : null}
    {library ? <ul className={ds.lineList}>{library.checks.map(({ check, tone, text }) => <li key={check}><span className={tone === 'ok' ? ds.successText : ds.warningText}>{tone === 'ok' ? 'OK' : 'Note'}</span> {text}</li>)}</ul> : null}
    <p>{LIBRARY_POWER_NOTE}</p>
  </>;
}

/** What was decided, once the question is closed. */
export function LibraryDecision({ question }: { question: ClarificationQuestion }) {
  const answer = question.answer === ADD_LIBRARY ? 'You chose to add it.' : question.answer === SKIP_LIBRARY ? 'You chose not to add it.' : 'This was not answered.';
  return <p>The AI wanted to add <strong>{nameOf(question)}</strong>. {answer}</p>;
}

/**
 * Ask whether the AI may add libraries. One library is answered with one
 * press; with several, each gets its own choice and one button sends them all.
 *
 * @param props.clarification The open batch; every question in it is about a library.
 * @param props.onAnswer Sends the choices. A rejection shows its message and allows another try.
 * @returns The questions with their checks.
 * @example <LibraryQuestion clarification={batch} onAnswer={send} />
 */
export function LibraryQuestion({ clarification, onAnswer }: { readonly clarification: Clarification; readonly onAnswer: (answers: { questionId: number; value: string }[]) => Promise<void> }) {
  const { questions } = clarification;
  const [chosen, setChosen] = useState<Record<number, Choice>>({});
  const [pending, setPending] = useState<Choice | 'all' | null>(null);
  const [error, setError] = useState<string>();
  const sending = useRef(false);
  const single = questions.length === 1 ? questions[0]! : null;
  const send = async (choices: Record<number, Choice>, what: Choice | 'all') => {
    if (sending.current) return;
    sending.current = true; setPending(what); setError(undefined);
    try { await onAnswer(questions.map(({ id }) => ({ questionId: id, value: choices[id]! }))); }
    catch (cause) { sending.current = false; setPending(null); setError(cause instanceof Error ? cause.message : 'The answer could not be saved.'); }
  };
  const others = describeOtherLibraries(questions[0]?.library?.others ?? 0, questions.length);
  return <div className={ds.clarificationCard}>
    <p className={ds.source}>The AI’s reason: “<UntrustedText value={questions[0]?.rationale ?? ''} />”</p>
    {questions.map((question) => <fieldset key={question.id} className={ds.stackTight}>
      <legend>The AI wants to add <strong>{nameOf(question)}</strong>{question.library ? ` ${question.library.version}` : ''}</legend>
      <Facts question={question} />
      {single ? null : <div className={ds.row}>{(question.options ?? []).map(({ value, label }) => <label key={value} className={ds.row}><input type="radio" name={`library-${question.id}`} checked={chosen[question.id] === value} onChange={() => setChosen((current) => ({ ...current, [question.id]: value as Choice }))} />{label}</label>)}</div>}
    </fieldset>)}
    {others ? <p>{others}</p> : null}
    {error ? <p className={ds.dangerText} role="alert">{error}</p> : null}
    <div className={ds.row}>{single ? <>
      <button type="button" className={ds.btnMain} disabled={pending !== null} onClick={() => void send({ [single.id]: ADD_LIBRARY }, ADD_LIBRARY)}>{pending === ADD_LIBRARY ? 'Adding…' : 'Add it'}</button>
      <button type="button" className={ds.btnPlain} disabled={pending !== null} onClick={() => void send({ [single.id]: SKIP_LIBRARY }, SKIP_LIBRARY)}>{pending === SKIP_LIBRARY ? 'Sending…' : 'Don’t add it'}</button>
    </> : <button type="button" className={ds.btnMain} disabled={pending !== null || questions.some(({ id }) => !chosen[id])} onClick={() => void send(chosen, 'all')}>{pending ? 'Sending…' : 'Continue'}</button>}</div>
    <p className={ds.smallMuted}>{single ? `If you add it, you won’t be asked about ${nameOf(single)} again.` : 'You won’t be asked again about the ones you add.'} {LIBRARY_LOOKUP_NOTE}</p>
  </div>;
}
