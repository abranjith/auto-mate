import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AgentConfig, AgentConfigUpdate, ProviderCatalogEntryResponse } from '@automate/core';
import { refreshConnection, removeCredential, usePersonalSignIn, type SignInSide } from '../../api/connection-queries';
import { ds } from '../../design-system/tokens';
import { useOnce } from '../shared/use-once';
import { CheckProblem } from '../setup/check-problem';
import { SwitchChoices } from '../setup/switch-choices';
import { useSwitchSignIn } from '../setup/use-switch-sign-in';

/** Which of the two sign-ins is in use. An environment variable is something Pi already has. */
export function sideInUse(config: AgentConfig | null, entry: ProviderCatalogEntryResponse | undefined): SignInSide {
  return config?.auth.mode === 'managed' && entry?.credentialSource === 'managed' ? 'separate' : 'personal';
}

const list = (names: readonly string[]): string => new Intl.ListFormat('en', { type: 'conjunction' }).format(names);

/** Remove the separate sign-in, after saying what stops working. */
function RemoveSignIn({ entry, onRemoved }: { readonly entry: ProviderCatalogEntryResponse; readonly onRemoved: () => void }) {
  const client = useQueryClient();
  const action = useOnce();
  const [asking, setAsking] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  if (!asking) return <button ref={opener} type="button" className={ds.btnQuietDanger} onClick={() => setAsking(true)}>Remove</button>;
  const remove = (): void => void action.run(async () => { await removeCredential(entry.id); onRemoved(); await refreshConnection(client); });
  return <div className={ds.noteDanger} role="group" aria-label={`Remove the sign-in for ${entry.label}`}>
    <p>Remove the sign-in saved for {entry.label}? {entry.alsoInEnvironment ? 'The key set up on this computer is used instead.' : 'Auto-Mate can then no longer ask the AI for anything, and a task that is running now may stop.'}</p>
    <div className={ds.row}><button type="button" className={ds.btnPlainSmall} autoFocus disabled={action.pending} onClick={() => setAsking(false)}>Keep it</button><button type="button" className={ds.btnFilledDanger} disabled={action.pending} onClick={remove}>{action.pending ? 'Removing…' : 'Remove sign-in'}</button></div>
    {action.error ? <p role="alert" className={ds.dangerText}>{action.error}</p> : null}
  </div>;
}

/** One of the two sign-ins, with what it is in plain words. */
function Side({ checked, label, description, disabled, onChoose, children }: { readonly checked: boolean; readonly label: string; readonly description: string; readonly disabled: boolean; readonly onChoose: () => void; readonly children?: ReactNode }) {
  return <div>
    <label className={ds.optionRow}><input type="radio" name="sign-in-side" className={ds.optionInput} checked={checked} disabled={disabled} onChange={onChoose} /><span>{label}<span className={`block ${ds.smallMuted}`}>{description}</span></span></label>
    {children}
  </div>;
}

/** Name a different file, for a Pi that keeps its sign-in elsewhere. */
function PersonalFile({ config, saving, onSave }: { readonly config: AgentConfig; readonly saving: boolean; readonly onSave: (update: AgentConfigUpdate) => void }) {
  const saved = config.auth.mode === 'personal-pi' ? config.auth.authPath ?? '' : '';
  const [path, setPath] = useState(saved);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const { provider, model, thinking } = config;
    onSave({ provider, model, ...(thinking ? { thinking } : {}), auth: { mode: 'personal-pi', ...(path.trim() ? { authPath: path.trim() } : {}) } });
  };
  return <form className={ds.fieldGroup} onSubmit={submit}>
    <label className={ds.fieldLabel} htmlFor="agent-auth-path">Where Pi keeps its sign-in, if it is somewhere else</label>
    <div className={ds.fieldRow}><input id="agent-auth-path" className={ds.fieldInput} type="text" autoComplete="off" spellCheck={false} disabled={saving} value={path} onChange={(event) => setPath(event.target.value)} /><button type="submit" className={ds.btnPlain} disabled={saving || path.trim() === saved}>Use</button></div>
  </form>;
}

/** Props for {@link SignInSource}. */
export interface SignInSourceProps {
  readonly config: AgentConfig | null;
  readonly providers: readonly ProviderCatalogEntryResponse[];
  readonly saving: boolean;
  /** Why the last file could not be used. */
  readonly errorMessage?: string;
  readonly onSave: (update: AgentConfigUpdate) => void;
  /** Open the form that makes a separate sign-in. */
  readonly onSignIn: () => void;
}

/**
 * Which sign-in Auto-Mate uses, and switching between the two.
 *
 * **Remove** and **Replace** belong to the separate sign-in only: the person's
 * own Pi sign-in is never changed from here.
 *
 * @param props See {@link SignInSourceProps}.
 * @returns The fold.
 * @example <SignInSource config={config} providers={providers} saving={false} onSave={save} onSignIn={open} />
 */
export function SignInSource({ config, providers, saving, errorMessage, onSave, onSignIn }: SignInSourceProps) {
  const personal = usePersonalSignIn().data?.providers ?? [];
  const switching = useSwitchSignIn();
  const [chosen, setChosen] = useState<SignInSide | null>(null);
  const entry = providers.find(({ id }) => id === config?.provider);
  const current = sideInUse(config, entry);
  const side = chosen ?? current;
  const saved = entry?.credentialSource === 'managed';
  const variables = providers.filter(({ credentialSource }) => credentialSource === 'environment');
  const pi = [
    ...(personal.length > 0 ? [`Your Pi sign-in, for ${list(personal.map(({ label }) => label))}.`] : []),
    ...(variables.length > 0 ? [`Set up on this computer, for ${list(variables.map(({ label }) => label))}.`] : []),
  ];
  const { last } = switching;
  const nothingThere = last?.response.outcome === 'choose_provider' && last.response.providers.length === 0;
  const failed = last?.response.outcome === 'used' && last.response.check && last.response.check.status !== 'works' ? last.response.check : null;
  /** What the last switch said is about a sign-in that no longer exists. */
  const forget = (): void => { setChosen(null); switching.clear(); };
  const choose = (next: SignInSide): void => { setChosen(next); switching.clear(); };
  return <details>
    <summary className={ds.foldSummary}>Sign-in: {current === 'separate' ? 'a separate one for Auto-Mate' : 'what Pi already has'}</summary>
    <div className={ds.section}>
      <fieldset disabled={switching.pending}><legend className={ds.srOnly}>Which sign-in to use</legend>
        <Side checked={side === 'separate'} disabled={switching.pending} onChoose={() => choose('separate')} label="A separate sign-in for Auto-Mate" description="Saved on this computer. It is never shown again. A program Auto-Mate runs could read it.">
          {saved && entry ? <div className={ds.row}><button type="button" className={ds.btnPlainSmall} onClick={onSignIn}>Replace</button><RemoveSignIn key={entry.id} entry={entry} onRemoved={forget} /></div> : null}
        </Side>
        <Side checked={side === 'personal'} disabled={switching.pending} onChoose={() => choose('personal')} label="What Pi already has" description={pi.length > 0 ? pi.join(' ') : 'Nothing was found on this computer.'} />
      </fieldset>
      {entry?.alsoInEnvironment ? <p className={ds.small}>There is also a key for {entry.label} set up on this computer. The {saved ? 'separate' : 'Pi'} sign-in is the one in use.</p> : null}
      <p className={ds.smallMuted}>Switching keeps both sign-ins. If the service or model changes, you approve files again.</p>
      {side !== current ? <div><button type="button" className={ds.btnPlain} disabled={switching.pending} onClick={() => switching.switchTo(side)}>{switching.pending ? 'Checking…' : 'Use this sign-in'}</button></div> : null}
      {nothingThere ? <p role="status">{last.side === 'separate' ? <>There is no separate sign-in yet. <button type="button" className={ds.linkButton} onClick={onSignIn}>Sign in to an AI service</button></> : 'Pi has no sign-in on this computer, so nothing changed.'}</p> : <SwitchChoices switching={switching} providers={providers} />}
      {failed ? <CheckProblem status={failed.status as Exclude<typeof failed.status, 'works'>} service={entry?.label ?? 'The AI service'} {...(failed.technicalMessage ? { technical: failed.technicalMessage } : {})} /> : null}
      {switching.error ?? errorMessage ? <p role="alert" className={ds.dangerText}>{switching.error ?? errorMessage}</p> : null}
      {config ? <PersonalFile key={JSON.stringify(config.auth)} config={config} saving={saving} onSave={onSave} /> : null}
    </div>
  </details>;
}
