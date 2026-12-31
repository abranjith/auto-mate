import { useState, type FormEvent } from 'react';
import type { SignInQuestion } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { OptionList } from '../shared/option-list';
import { SecretField } from './secret-field';

/**
 * One question from Pi, in Pi's words, with the field that fits it.
 *
 * The answer lives in this component only and is cleared once it is accepted.
 * Give it `key={question.id}` so the next question starts empty.
 *
 * @param props.onAnswer Sends the answer and resolves to true when it was accepted.
 * @returns The form.
 * @example <SignInQuestionForm key={question.id} question={question} busy={false} submitLabel="Continue" onAnswer={answer} />
 */
export function SignInQuestionForm({ question, busy, submitLabel, onAnswer }: {
  readonly question: SignInQuestion; readonly busy: boolean; readonly submitLabel: string; readonly onAnswer: (value: string) => Promise<boolean>;
}) {
  // Pi puts its recommendation first.
  const [value, setValue] = useState(question.type === 'select' ? question.options?.[0]?.id ?? '' : '');
  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (value.trim() !== '' && await onAnswer(value)) setValue('');
  };
  const fieldId = `question-${question.id}`;
  return <form className={ds.section} autoComplete="off" onSubmit={(event) => void submit(event)}>
    {question.type === 'select'
      ? <OptionList name={fieldId} legend={question.message} options={question.options ?? []} value={value} onChange={setValue} disabled={busy} long={(question.options?.length ?? 0) > 6} />
      : question.type === 'secret'
        ? <SecretField label={question.message} value={value} onChange={setValue} disabled={busy} {...(question.placeholder ? { placeholder: question.placeholder } : {})} />
        : <div className={ds.fieldGroup}>
            <label className={ds.fieldLabel} htmlFor={fieldId}>{question.message}</label>
            <input id={fieldId} className={ds.fieldInput} type="text" autoComplete="off" spellCheck={false} value={value} disabled={busy} placeholder={question.placeholder} onChange={(event) => setValue(event.target.value)} />
          </div>}
    <div><button type="submit" className={question.type === 'manual_code' ? ds.btnPlain : ds.btnMain} disabled={busy || value.trim() === ''}>{submitLabel}</button></div>
  </form>;
}
