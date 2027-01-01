import { useState, type FormEvent } from 'react';
import { APP_FIX_REQUEST, MAX_APP_NAME_CHARS, MAX_REVIEW_FEEDBACK_CHARS, appNameProblem, feedbackProblem } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { PROVIDER_NOTICE_ID, ProviderNotice, useProviderMissing } from '../setup/provider-notice';
import { useOnce } from '../shared/use-once';
import { SendingNotice } from './sending-notice';

const NO_RETRY = "Your answer is saved, but a new attempt can't start until one is.";
export type RejectApp = (feedback: string) => Promise<void>;

/** What is wrong, in the person's words. The next attempt gets them with the app's file. */
function RejectForm({ onReject, onBack }: { readonly onReject: RejectApp; readonly onBack?: () => void }) {
  const [feedback, setFeedback] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const { pending, error, run } = useOnce();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = feedbackProblem(feedback);
    setProblem(found);
    if (!found) void run(() => onReject(feedback));
  };
  return <form className={ds.section} onSubmit={submit}>
    <label className={ds.fieldGroup}><span className={ds.fieldLabel}>What is wrong? The next attempt will be told exactly this.</span>
      <textarea autoFocus={onBack !== undefined} className={ds.fieldArea} value={feedback} maxLength={MAX_REVIEW_FEEDBACK_CHARS} onChange={(event) => setFeedback(event.target.value)} /></label>
    <SendingNotice />
    <ProviderNotice>{NO_RETRY}</ProviderNotice>
    {problem ?? error ? <p role="alert" className={ds.dangerText}>{problem ?? error}</p> : null}
    <div className={ds.row}><button type="submit" className={ds.btnMain} disabled={pending}>{pending ? 'Sending…' : 'Try again with this'}</button>
      {onBack ? <button type="button" className={ds.btnPlain} disabled={pending} onClick={onBack}>Back</button> : null}</div>
  </form>;
}

/** The app was made for a version that is no longer the current one, so it can only be made again. */
export function OutdatedApp({ appDeleted, onReject }: { readonly appDeleted: boolean; readonly onReject: RejectApp }) {
  if (appDeleted) return <p role="alert">The app this was made for was deleted, so this version can&apos;t be kept. You can ask for a new app instead.</p>;
  return <div className={ds.section}><p>This app got a newer version after this change was made, so this one can&apos;t be kept. Say what you wanted, and the AI applies it to the current version.</p><RejectForm onReject={onReject} /></div>;
}

/** The answer after a trial that opened properly: a name, **Keep this app**, and **Something's wrong** (UX-059). */
export function KeepApp({ name, onKeep, onReject }: { readonly name: string; readonly onKeep: (name: string) => Promise<void>; readonly onReject: RejectApp }) {
  const [value, setValue] = useState(name);
  const [rejecting, setRejecting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { pending, error, run } = useOnce();
  if (rejecting) return <RejectForm onReject={onReject} onBack={() => setRejecting(false)} />;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = appNameProblem(value);
    setProblem(found);
    if (!found) void run(() => onKeep(value.trim()));
  };
  return <form className={ds.section} onSubmit={submit}>
    <label className={ds.fieldGroup}><span className={ds.fieldLabel}>Name</span><input className={ds.fieldInput} value={value} maxLength={MAX_APP_NAME_CHARS} autoComplete="off" onChange={(event) => setValue(event.target.value)} /></label>
    {problem ?? error ? <p role="alert" className={ds.dangerText}>{problem ?? error}</p> : null}
    <div className={ds.row}><button type="submit" className={ds.btnMain} disabled={pending}>{pending ? 'Keeping…' : 'Keep this app'}</button>
      <button type="button" className={ds.btnPlain} disabled={pending} onClick={() => setRejecting(true)}>Something&apos;s wrong</button></div>
  </form>;
}

/** An app that did not open properly is fixed or checked again, never kept (UX-060). */
export function FixApp({ onReject, onCheckAgain }: { readonly onReject: RejectApp; readonly onCheckAgain: () => void }) {
  const missing = useProviderMissing();
  const { pending, error, run } = useOnce();
  return <div className={ds.section}>
    <SendingNotice id="fix-sends" />
    <ProviderNotice />
    {error ? <p role="alert" className={ds.dangerText}>{error}</p> : null}
    <div className={ds.row}><button type="button" className={ds.btnMain} disabled={pending || missing} aria-describedby={missing ? PROVIDER_NOTICE_ID : 'fix-sends'} onClick={() => void run(() => onReject(APP_FIX_REQUEST))}>{pending ? 'Sending…' : 'Ask the AI to fix it'}</button>
      <button type="button" className={ds.btnPlain} disabled={pending} onClick={onCheckAgain}>Check again</button></div>
  </div>;
}
