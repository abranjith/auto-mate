import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { SETUP_STEPS, type SetupState, type SetupStepId } from '@automate/core';
import { messageFor, useAgentConfig, useProviderCatalog } from '../../api/agent-queries';
import { usePersonalSignIn } from '../../api/connection-queries';
import { useSetupEvent, useSetupState } from '../../api/setup-queries';
import { ds } from '../../design-system/tokens';
import { selectionNames, type SelectionNames } from '../shared/service-names';
import { useOnce } from '../shared/use-once';
import { ConnectStep } from './connect-step';
import { SampleStep } from './sample-step';
import { WhatIsSentStep } from './what-is-sent-step';

/** A finished step on one line (UX-013). */
function DoneLine({ text, action, onOpen }: { readonly text: string; readonly action: string; readonly onOpen: () => void }) {
  return <div className={ds.doneLine}><span><span className={ds.doneTick} aria-hidden="true">✓</span>{text}</span><button type="button" className={ds.linkButton} onClick={onOpen}>{action}</button></div>;
}

/** The finished steps before the open one. */
function DoneSteps({ state, open, names, onOpen }: { readonly state: SetupState; readonly open: SetupStepId | null; readonly names: SelectionNames | null; readonly onOpen: (step: SetupStepId) => void }) {
  const before = open === null ? SETUP_STEPS : SETUP_STEPS.slice(0, SETUP_STEPS.indexOf(open));
  const done = (id: SetupStepId): boolean => before.includes(id) && state.steps.some((step) => step.id === id && step.done);
  return <div>
    {done('connect') ? <DoneLine text={names ? `Connected to ${names.service}, ${names.model}` : 'An AI service is connected'} action="Change" onOpen={() => onOpen('connect')} /> : null}
    {done('what_is_sent') ? <DoneLine text="You've seen what is sent and what runs here" action="Read again" onOpen={() => onOpen('what_is_sent')} /> : null}
    {done('sample') ? <DoneLine text="You finished a sample" action="Try another" onOpen={() => onOpen('sample')} /> : null}
  </div>;
}

/** Leave setup. It stays available from Settings (UX-014). */
function SkipLink() {
  const record = useSetupEvent();
  const navigate = useNavigate();
  const action = useOnce();
  const skip = (): void => void action.run(async () => { await record('dismissed'); await navigate({ to: '/new' }); });
  return <div>
    <button type="button" className={ds.linkButton} disabled={action.pending} onClick={skip}>Skip for now</button>
    <p className={ds.smallMuted}>You can open setup again from Settings.</p>
    {action.error ? <p role="alert" className={ds.dangerText}>{action.error}</p> : null}
  </div>;
}

/** Step 1 with everything it needs to know first. */
function LoadedConnectStep({ changing, onDone }: { readonly changing: boolean; readonly onDone: () => void }): ReactNode {
  const config = useAgentConfig();
  const catalog = useProviderCatalog();
  const personal = usePersonalSignIn();
  if (config.isPending || catalog.isPending || personal.isPending) return <><h2 className={ds.panelTitle} tabIndex={-1}>Connect an AI service</h2><p role="status" className={ds.smallMuted}>Looking for what is already set up…</p></>;
  const providers = catalog.data?.providers ?? [];
  if (providers.length === 0) return <><h2 className={ds.panelTitle} tabIndex={-1}>Connect an AI service</h2><p role="alert" className={ds.dangerText}>{catalog.isError ? messageFor(catalog.error) : 'The list of AI services could not be read.'}</p><div><button type="button" className={ds.btnMain} onClick={() => void catalog.refetch()}>Try again</button></div></>;
  return <ConnectStep config={config.data ?? null} providers={providers} personal={personal.data ?? { found: false, providers: [] }} changing={changing} onDone={onDone} />;
}

/** Nothing is left to do. */
function Finished() {
  return <><h2 className={ds.panelTitle} tabIndex={-1}>You&apos;re ready</h2><p>Auto-Mate is set up. Give it a file and say what you want.</p><div><Link className={ds.btnMain} to="/new">Start a task</Link></div></>;
}

/** Tell the server setup was opened, once for each visit. A failure changes nothing on the page. */
function useStarted(): void {
  const record = useSetupEvent();
  const sent = useRef(false);
  useEffect(() => { if (sent.current) return; sent.current = true; record('started').catch(() => undefined); });
}

/** The guided first run: one open step at a time, reachable whenever the person wants it. @param props.first The step to open instead of the first unfinished one. @returns The page. @example <SetupPage /> */
export function SetupPage({ first = null }: { readonly first?: SetupStepId | null }) {
  const setup = useSetupState();
  const config = useAgentConfig();
  const catalog = useProviderCatalog();
  const [chosen, setChosen] = useState<SetupStepId | null>(first);
  const panel = useRef<HTMLElement>(null);
  const shown = useRef<string | null>(null);
  useStarted();
  const state = setup.data;
  const connected = state?.steps.some(({ id, done }) => id === 'connect' && done) ?? false;
  // Nothing after step 1 makes sense without a connection, so any other choice leads there first.
  const open = state === undefined ? null : !connected && chosen !== null ? 'connect' : chosen ?? state.currentStep;
  useEffect(() => {
    if (!state) return;
    const step = open ?? 'finished';
    if (shown.current !== null && shown.current !== step) panel.current?.querySelector<HTMLElement>('h2')?.focus();
    shown.current = step;
  }, [open, state]);
  if (setup.isPending) return <section className={ds.setupPage}><h1 className={ds.pageTitle}>Set up Auto-Mate</h1><p role="status" className={ds.smallMuted}>Loading…</p></section>;
  if (!state) return <section className={ds.setupPage}><h1 className={ds.pageTitle}>Set up Auto-Mate</h1><p role="alert" className={ds.dangerText}>{messageFor(setup.error)}</p><div className={ds.row}><button type="button" className={ds.btnMain} onClick={() => void setup.refetch()}>Try again</button><Link className={ds.linkButton} to="/new">Go to New task</Link></div></section>;
  const names = selectionNames(config.data, catalog.data);
  const next = (): void => setChosen(null);
  return <div className={ds.setupPage}>
    <header className={ds.pageHead}><h1 className={ds.pageTitle}>Set up Auto-Mate</h1>{open ? <p className={ds.textMuted}>Step {SETUP_STEPS.indexOf(open) + 1} of {SETUP_STEPS.length}</p> : null}</header>
    <DoneSteps state={state} open={open} names={names} onOpen={setChosen} />
    <section ref={panel} className={ds.panel} aria-label={open ? 'This step' : 'Setup is finished'}>
      {open === 'connect' ? <LoadedConnectStep changing={connected} onDone={next} /> : null}
      {open === 'what_is_sent' ? <WhatIsSentStep service={names?.service ?? 'the AI service'} onDone={next} /> : null}
      {open === 'sample' ? <SampleStep state={state} /> : null}
      {open === null ? <Finished /> : null}
    </section>
    {state.finished ? <p><Link className={ds.linkButton} to="/new">Go to New task</Link></p> : <SkipLink />}
  </div>;
}
