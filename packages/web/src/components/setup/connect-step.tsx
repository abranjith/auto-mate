import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AgentConfigResponse, ConnectionCheckResponse, PersonalSignInResponse, ProviderCatalogEntryResponse } from '@automate/core';
import { checkConnection, refreshConnection } from '../../api/connection-queries';
import { useSetupEvent } from '../../api/setup-queries';
import { ds } from '../../design-system/tokens';
import { selectionNames, type SelectionNames } from '../shared/service-names';
import { useOnce } from '../shared/use-once';
import { CheckProblem } from './check-problem';
import { SignInForm } from './sign-in-form';
import { SwitchChoices } from './switch-choices';
import { useSwitchSignIn } from './use-switch-sign-in';

const list = (names: readonly string[]): string => new Intl.ListFormat('en', { type: 'conjunction' }).format(names);
type FailedCheck = ConnectionCheckResponse & { readonly status: Exclude<ConnectionCheckResponse['status'], 'works'> };
const failure = (check: ConnectionCheckResponse | null | undefined): FailedCheck | null => (check && check.status !== 'works' ? check as FailedCheck : null);

/** Props shared by the ways to connect. */
interface WayProps {
  readonly providers: readonly ProviderCatalogEntryResponse[];
  /** The step is done; go on. */
  readonly onConnected: () => void;
  /** Go on although the check found a problem. */
  readonly onContinue: () => void;
  /** True while the step is being finished, when no button may start another paid check. */
  readonly finishing: boolean;
}

/** One press for a person who already uses Pi (UX-015). */
function PersonalWay({ personal, providers, onConnected, onContinue, finishing, onSeparate }: WayProps & { readonly personal: PersonalSignInResponse; readonly onSeparate: () => void }) {
  const switching = useSwitchSignIn();
  const busy = switching.pending || finishing;
  const response = switching.last?.response;
  const problem = failure(response?.check);
  const worked = response?.outcome === 'used' && problem === null;
  useEffect(() => { if (worked) onConnected(); }, [worked, onConnected]);
  const service = providers.find(({ id }) => id === response?.provider)?.label ?? 'The AI service';
  return <>
    <p>Pi is the tool Auto-Mate uses to talk to AI services. Auto-Mate can use the sign-in you already have, and won&apos;t change it.</p>
    <p className={ds.smallMuted}>Found: {list(personal.providers.map(({ label }) => label))}. The service charges your account for what you use. Checking sends one very short message.</p>
    {problem ? <CheckProblem status={problem.status} service={service} {...(problem.technicalMessage ? { technical: problem.technicalMessage } : {})} /> : null}
    {switching.error ? <p role="alert" className={ds.dangerText}>{switching.error}</p> : null}
    <SwitchChoices switching={switching} providers={providers} />
    <div className={ds.row}>
      {response && response.outcome !== 'used' ? null : <button type="button" className={ds.btnMain} disabled={busy} onClick={() => switching.switchTo('personal')}>{busy ? 'Checking…' : problem ? 'Check again' : 'Use my Pi sign-in'}</button>}
      {problem ? <button type="button" className={ds.btnPlain} disabled={busy} onClick={onContinue}>Continue anyway</button> : null}
      <button type="button" className={ds.btnPlain} disabled={busy} onClick={onSeparate}>Use a separate sign-in for Auto-Mate</button>
    </div>
  </>;
}

/** Check what is already set up, by itself when it comes from an environment variable. */
function ExistingWay({ names, automatic, others, onConnected, onContinue, finishing }: Omit<WayProps, 'providers'> & { readonly names: SelectionNames; readonly automatic: boolean; readonly others: ReactNode }) {
  const action = useOnce();
  const [check, setCheck] = useState<ConnectionCheckResponse | null>(null);
  const started = useRef(false);
  const run = (): void => void action.run(async () => { const result = await checkConnection(); setCheck(result); if (result.status === 'works') onConnected(); });
  useEffect(() => { if (automatic && !started.current) { started.current = true; run(); } });
  const problem = failure(check);
  const busy = action.pending || finishing;
  return <>
    {problem ? <CheckProblem status={problem.status} service={names.service} {...(problem.technicalMessage ? { technical: problem.technicalMessage } : {})} /> : <p role="status">{names.service}, {names.model} is already set up on this computer. {action.pending ? 'Checking that it works. This sends one very short message and may cost a tiny amount.' : ''}</p>}
    {action.error ? <p role="alert" className={ds.dangerText}>{action.error}</p> : null}
    <div className={ds.row}>
      <button type="button" className={ds.btnMain} disabled={busy} onClick={run}>{busy ? 'Checking…' : check || action.error ? 'Check again' : 'Check and use it'}</button>
      {problem ? <button type="button" className={ds.btnPlain} disabled={busy} onClick={onContinue}>Continue anyway</button> : null}
      {others}
    </div>
  </>;
}

/** Props for {@link ConnectStep}. */
export interface ConnectStepProps {
  readonly config: AgentConfigResponse;
  readonly providers: readonly ProviderCatalogEntryResponse[];
  readonly personal: PersonalSignInResponse;
  /** True when the person came back to change a connection that works. */
  readonly changing: boolean;
  /** Called when the step is done, after the page reread its state. */
  readonly onDone: () => void;
}

type Way = 'existing' | 'personal' | 'form';

/** Pick the first way that fits what is on this computer. */
function firstWay({ config, providers, personal, changing }: ConnectStepProps): Way {
  const entry = providers.find(({ id }) => id === config?.provider);
  if (!changing && entry?.credentialAvailable) return 'existing';
  return personal.found ? 'personal' : 'form';
}

/**
 * Step 1 of setup: connect an AI service.
 *
 * What Pi already has comes first. The way is chosen once, so a check that
 * fails does not swap the page under the person.
 *
 * @param props See {@link ConnectStepProps}.
 * @returns The panel's content.
 * @example <ConnectStep config={config} providers={providers} personal={personal} changing={false} onDone={next} />
 */
export function ConnectStep(props: ConnectStepProps) {
  const { config, providers, personal, onDone } = props;
  const client = useQueryClient();
  const record = useSetupEvent();
  const action = useOnce();
  const [way, setWay] = useState<Way>(() => firstWay(props));
  const automatic = useRef(providers.find(({ id }) => id === config?.provider)?.credentialSource === 'environment');
  const finish = (): void => void action.run(async () => { await record('provider_confirmed'); await refreshConnection(client); onDone(); });
  const finishRef = useRef(finish);
  finishRef.current = finish;
  const [stable] = useState(() => () => finishRef.current());
  const names = selectionNames(config, { providers: [...providers] });
  const title = way === 'existing' ? 'Your AI service' : 'You already use Pi on this computer';
  const separate = <button type="button" className={ds.btnPlain} onClick={() => setWay('form')}>Use a separate sign-in for Auto-Mate</button>;
  return <>
    {way === 'form' ? null : <h2 className={ds.panelTitle} tabIndex={-1}>{title}</h2>}
    {way === 'existing' && names ? <ExistingWay names={names} automatic={automatic.current} onConnected={stable} onContinue={stable} finishing={action.pending} others={<>{personal.found ? <button type="button" className={ds.btnPlain} onClick={() => setWay('personal')}>Use my Pi sign-in</button> : null}{separate}</>} /> : null}
    {way === 'personal' ? <PersonalWay personal={personal} providers={providers} onConnected={stable} onContinue={stable} finishing={action.pending} onSeparate={() => setWay('form')} /> : null}
    {way === 'form' ? <SignInForm providers={providers} initialProvider={config?.provider ?? null} onDone={stable} /> : null}
    {way === 'form' && personal.found ? <div><button type="button" className={ds.linkButton} onClick={() => setWay('personal')}>Use my Pi sign-in instead</button></div> : null}
    {action.error ? <p role="alert" className={ds.dangerText}>{action.error} <button type="button" className={ds.linkButton} onClick={finish}>Try again</button></p> : null}
  </>;
}
