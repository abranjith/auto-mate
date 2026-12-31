import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { ProviderCatalogEntryResponse, SignInMethod, SignInState } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { OptionList } from '../shared/option-list';
import { TechnicalDetails } from '../shared/technical-details';
import { AccountSignIn } from './account-sign-in';
import { CheckProblem } from './check-problem';
import { KeyHelp } from './key-help';
import { ProviderPicker } from './provider-picker';
import { SecretField } from './secret-field';
import { SignInQuestionForm } from './sign-in-question';
import { isOpen, useSignIn, type SignInControls } from './use-sign-in';

const METHOD_LABELS: Readonly<Record<SignInMethod, string>> = { api_key: 'With a key', oauth: 'With your account' };
const COST_NOTE = 'Sends one very short message to check. This may cost a tiny amount.';

/** Props for {@link SignInForm}. */
export interface SignInFormProps {
  readonly providers: readonly ProviderCatalogEntryResponse[];
  /** The service to start with, when one is already in use. */
  readonly initialProvider?: string | null;
  /** Called once a sign-in is saved and the person has seen any problem with it. */
  readonly onDone: (signIn: SignInState) => void;
}

/** Choose a service and a way to sign in, and enter a key. */
function ChoiceForm({ providers, controls, initialProvider, busy }: { readonly providers: readonly ProviderCatalogEntryResponse[]; readonly controls: SignInControls; readonly initialProvider: string | null; readonly busy: boolean }) {
  const usable = providers.filter(({ signIn }) => signIn.length > 0);
  const [provider, setProvider] = useState(usable.some(({ id }) => id === initialProvider) ? initialProvider : null);
  const [picked, setPicked] = useState<SignInMethod>('api_key');
  const [key, setKey] = useState('');
  const entry = usable.find(({ id }) => id === provider);
  const methods = entry?.signIn.map(({ method }) => method) ?? [];
  const method = methods.includes(picked) ? picked : methods[0];
  const missing = !entry ? 'Choose an AI service first.' : method === 'api_key' && key.trim() === '' ? 'Enter your key first.' : null;
  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (missing !== null || !entry || !method) return;
    if (await controls.start({ provider: entry.id, method }, method === 'api_key' ? key : undefined)) setKey('');
  };
  return <form className={ds.section} autoComplete="off" onSubmit={(event) => void submit(event)}>
    <p>Auto-Mate needs an AI service to write its programs. You use your own account with it, and the service may charge you.</p>
    <KeyHelp />
    <ProviderPicker providers={usable} value={provider} onChange={(id) => { setProvider(id); setKey(''); }} disabled={busy} />
    {methods.length > 1 && method ? <OptionList name="sign-in-method" legend="How do you want to sign in?" value={method} disabled={busy} onChange={(id) => { setPicked(id as SignInMethod); setKey(''); }}
      options={(['api_key', 'oauth'] as const).filter((id) => methods.includes(id)).map((id) => ({ id, label: METHOD_LABELS[id] }))} /> : null}
    {entry && method === 'api_key' ? <SecretField label="Key" value={key} onChange={setKey} disabled={busy} /> : null}
    {entry && method === 'oauth' ? <p className={ds.smallMuted}>You finish on the service&apos;s own page. This replaces any separate sign-in saved for {entry.label}. It is saved on this computer, and a program Auto-Mate runs could read it.</p> : null}
    <div className={ds.fieldGroup}>
      <div><button type="submit" className={ds.btnMain} disabled={busy || missing !== null} aria-describedby="connect-note">{busy ? 'Checking…' : method === 'oauth' ? 'Continue' : 'Connect'}</button></div>
      <p id="connect-note" className={ds.smallMuted} role="status">{busy ? COST_NOTE : missing ?? COST_NOTE}</p>
    </div>
  </form>;
}

/** Enter a key again after the service refused the last one, which is no longer anywhere on the page. */
function KeyAgain({ signIn, service, controls, busy }: { readonly signIn: SignInState; readonly service: string; readonly controls: SignInControls; readonly busy: boolean }) {
  const [key, setKey] = useState('');
  const { check } = signIn;
  const problemId = useId();
  const refused = check !== null && check !== undefined && check.status !== 'works' && signIn.phase === 'not_saved';
  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (key.trim() !== '' && await controls.start({ provider: signIn.provider, method: signIn.method }, key)) setKey('');
  };
  return <form className={ds.section} autoComplete="off" onSubmit={(event) => void submit(event)}>
    {refused && check.status !== 'works' ? <CheckProblem key={signIn.id} headlineId={problemId} status={check.status} service={service} saved={false} {...(check.technicalMessage ? { technical: check.technicalMessage } : {})} /> : null}
    <SecretField label="Enter the key again" value={key} onChange={setKey} disabled={busy} {...(refused ? { describedBy: problemId } : {})} />
    <div className={ds.row}>
      <button type="submit" className={ds.btnMain} disabled={busy || key.trim() === ''}>{busy ? 'Checking…' : 'Connect'}</button>
      <button type="button" className={ds.btnPlain} disabled={busy} onClick={() => void controls.saveAnyway()}>Save anyway</button>
    </div>
    <p className={ds.smallMuted}>Save anyway if you know the key is right, for example when the account only needs credit.</p>
  </form>;
}

/** A sign-in that ended without being saved. */
function Ended({ signIn, onRestart }: { readonly signIn: SignInState; readonly onRestart: () => void }) {
  const text = signIn.phase === 'expired' ? 'The sign-in ran out of time. Nothing was saved.' : signIn.phase === 'cancelled' ? 'The sign-in was cancelled. Nothing was saved.' : signIn.error?.message ?? 'The sign-in did not finish. Try again.';
  return <>
    <div className={ds.noteDanger} role="alert"><p>{text}</p>{signIn.error?.technicalMessage ? <TechnicalDetails text={signIn.error.technicalMessage} /> : null}</div>
    <div><button type="button" className={ds.btnMain} onClick={onRestart}>Start again</button></div>
  </>;
}

/** Whether a saved sign-in needs a word before the page moves on. */
const needsAttention = (signIn: SignInState): boolean => signIn.check?.status !== 'works' || !signIn.permissionsRestricted;

/** A saved sign-in with something the person should know. */
function SavedWithNote({ signIn, service, onContinue, onRestart }: { readonly signIn: SignInState; readonly service: string; readonly onContinue: () => void; readonly onRestart: () => void }) {
  const { check } = signIn;
  return <>
    {check && check.status !== 'works' ? <CheckProblem status={check.status} service={service} saved {...(check.technicalMessage ? { technical: check.technicalMessage } : {})} /> : <p role="status">The connection works, and the sign-in was saved.</p>}
    {signIn.permissionsRestricted ? null : <div className={ds.noteWarning}><p><span className={ds.warningText}>The saved sign-in may be readable by others.</span> Auto-Mate could not close its folder to other accounts on this computer.</p></div>}
    <div className={ds.row}><button type="button" className={ds.btnMain} onClick={onContinue}>Continue</button><button type="button" className={ds.btnPlain} onClick={onRestart}>Sign in another way</button></div>
  </>;
}

/** What the form shows for one state. The choice stays on screen while its key is being checked (UX-018). */
function Stage({ signIn, service, controls, again, onDone }: { readonly signIn: SignInState; readonly service: string; readonly controls: SignInControls; readonly again: boolean; readonly onDone: (signIn: SignInState) => void }): ReactNode {
  const { busy, reset } = controls;
  if (signIn.phase === 'saved') return needsAttention(signIn) ? <SavedWithNote signIn={signIn} service={service} onContinue={() => onDone(signIn)} onRestart={reset} /> : <p role="status">Connected to {service}.</p>;
  if (!isOpen(signIn)) return <Ended signIn={signIn} onRestart={reset} />;
  if (signIn.phase === 'waiting' && signIn.method === 'oauth') return <AccountSignIn signIn={signIn} busy={busy} onAnswer={controls.answer} onCancel={() => void controls.cancel()} />;
  return <>
    <div className={ds.doneLine}><span>{service}, {signIn.method === 'api_key' ? 'with a key' : 'with your account'}</span><button type="button" className={ds.linkButton} disabled={busy} onClick={() => void controls.cancel()}>Change</button></div>
    {signIn.phase === 'not_saved' || again
      ? <KeyAgain signIn={signIn} service={service} controls={controls} busy={busy || signIn.phase !== 'not_saved'} />
      : signIn.question
        ? <SignInQuestionForm key={signIn.question.id} question={signIn.question} busy={busy} submitLabel={signIn.question.type === 'secret' ? 'Connect' : 'Continue'} onAnswer={controls.answer} />
        : <p role="status">Checking… {COST_NOTE}</p>}
  </>;
}

/**
 * Sign in to an AI service, in setup and in Settings.
 *
 * Everything after the choice is driven by Pi's questions and announcements;
 * no service has its own path here. A key lives in the field's own state only
 * and is cleared once it is sent.
 *
 * @param props See {@link SignInFormProps}.
 * @returns The form for the current state, under its own heading.
 * @example <SignInForm providers={providers} onDone={() => next()} />
 */
export function SignInForm({ providers, initialProvider = null, onDone }: SignInFormProps) {
  const controls = useSignIn();
  const { signIn, busy } = controls;
  const heading = useRef<HTMLHeadingElement>(null);
  const done = useRef<string | null>(null);
  /** True from the first refusal until the person changes the service, so a second check stays on the same form. */
  const [again, setAgain] = useState(false);
  const working = signIn?.phase === 'checking' || (signIn?.phase === 'waiting' && signIn.method === 'api_key');
  const choosing = signIn === null || (working && !again);
  const account = signIn?.phase === 'waiting' && signIn.method === 'oauth';
  const place = choosing ? 'choice' : account ? 'account' : signIn.question?.id ?? null;
  const firstPlace = useRef(place);
  useEffect(() => { if (signIn === null) setAgain(false); else if (signIn.phase === 'not_saved') setAgain(true); }, [signIn]);
  // Before the person can type, or focus would leave a field they already started on.
  useLayoutEffect(() => {
    if (place === null || place === firstPlace.current) return;
    firstPlace.current = null;
    heading.current?.focus();
  }, [place]);
  useEffect(() => {
    if (signIn?.phase !== 'saved' || needsAttention(signIn) || done.current === signIn.id) return;
    done.current = signIn.id;
    onDone(signIn);
  }, [signIn, onDone]);
  const service = providers.find(({ id }) => id === signIn?.provider)?.label ?? 'The AI service';
  return <>
    <h2 ref={heading} tabIndex={-1} className={ds.panelTitle}>{account ? "Finish signing in on the service's page" : 'Connect an AI service'}</h2>
    {controls.error ? <p className={ds.dangerText} role="alert">{controls.error}</p> : null}
    {choosing ? <ChoiceForm providers={providers} controls={controls} initialProvider={signIn?.provider ?? initialProvider} busy={busy || signIn !== null} /> : <Stage signIn={signIn} service={service} controls={controls} again={again && !signIn.question && isOpen(signIn)} onDone={onDone} />}
  </>;
}
