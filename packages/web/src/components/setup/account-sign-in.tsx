import { useEffect, useState } from 'react';
import type { SignInNotice, SignInState } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { SignInQuestionForm } from './sign-in-question';

const MINUTE_MS = 60_000;

/** Say how long is left, in whole minutes. @param until ISO time. @param now The current time in milliseconds. @returns The sentence. @example timeLeft(expiresAt, Date.now()) */
export function timeLeft(until: string, now: number): string {
  const minutes = Math.ceil((Date.parse(until) - now) / MINUTE_MS);
  if (!Number.isFinite(minutes) || minutes <= 1) return 'Less than a minute left.';
  return `${minutes} minutes left.`;
}

/** Reread the clock now and then, so the time left stays right. */
function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 10_000); return () => clearInterval(timer); }, []);
  return now;
}

/** The code to type on the service's page. */
function DeviceCode({ code }: { readonly code: string }) {
  const [copied, setCopied] = useState(false);
  const copy = (): void => { void navigator.clipboard?.writeText(code).then(() => setCopied(true), () => undefined); };
  return <div className={ds.fieldGroup}>
    <p className={ds.fieldLabel}>Asked for a code? Enter this one:</p>
    <div className={ds.row}><span className={ds.deviceCode}>{code}</span><button type="button" className={ds.btnPlainSmall} onClick={copy}>Copy</button><span role="status" className={ds.smallMuted}>{copied ? 'Copied.' : ''}</span></div>
  </div>;
}

const ofType = <T extends SignInNotice['type']>(notices: readonly SignInNotice[], type: T) => notices.filter((notice): notice is Extract<SignInNotice, { type: T }> => notice.type === type);

/** What Pi says while it works, as text and ordinary links. */
function PiMessages({ notices }: { readonly notices: readonly SignInNotice[] }) {
  const infos = ofType(notices, 'info');
  const progress = ofType(notices, 'progress').at(-1);
  const instructions = ofType(notices, 'auth_url').at(-1)?.instructions;
  if (infos.length === 0 && !progress && !instructions) return null;
  return <div className={`${ds.fieldGroup} ${ds.smallMuted}`}>
    {instructions ? <p>{instructions}</p> : null}
    {infos.map((info, index) => <p key={index}>{info.message}{info.links.map((link) => <span key={link.url}> <a className={ds.linkButton} href={link.url} target="_blank" rel="noopener noreferrer">{link.label}</a></span>)}</p>)}
    {progress ? <p>{progress.message}</p> : null}
  </div>;
}

/**
 * The account sign-in while the person is on the service's own page (UX-021).
 *
 * The code and the paste field appear only when Pi asks for them.
 *
 * @param props.signIn The sign-in, in the phase `waiting`.
 * @returns The three steps, the link, and the ways to finish by hand.
 * @example <AccountSignIn signIn={signIn} busy={false} onAnswer={answer} onCancel={cancel} />
 */
export function AccountSignIn({ signIn, busy, onAnswer, onCancel }: {
  readonly signIn: SignInState; readonly busy: boolean; readonly onAnswer: (value: string) => Promise<boolean>; readonly onCancel: () => void;
}) {
  const now = useNow();
  const device = ofType(signIn.notices, 'device_code').at(-1);
  const page = ofType(signIn.notices, 'auth_url').at(-1);
  const url = page?.url ?? device?.url ?? null;
  const paste = signIn.question?.type === 'manual_code' ? signIn.question : null;
  return <>
    <ol className={ds.numbered}><li>Open the sign-in page. It opens in a new tab.</li><li>Sign in and allow access.</li><li>Come back here. This page continues by itself.</li></ol>
    <div className={ds.row}>
      {url ? <a className={ds.btnMain} href={url} target="_blank" rel="noopener noreferrer">Open sign-in page</a> : null}
      <button type="button" className={ds.btnPlain} disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
    {(page ?? device) && !url ? <p className={ds.dangerText}>The service gave an address that is not secure, so Auto-Mate does not open it.</p> : null}
    <p className={ds.smallMuted} role="status">Waiting for you to finish. {timeLeft(device?.expiresAt ?? signIn.expiresAt, now)}</p>
    {device ? <DeviceCode code={device.userCode} /> : null}
    <PiMessages notices={signIn.notices} />
    {paste ? <div className={ds.fieldGroup}>
      <p className={ds.fieldLabel}>Finished, but nothing happened here?</p>
      <SignInQuestionForm key={paste.id} question={{ ...paste, message: "Paste the code, or the full address from your browser's address bar" }} busy={busy} submitLabel="Continue" onAnswer={onAnswer} />
    </div> : null}
  </>;
}
