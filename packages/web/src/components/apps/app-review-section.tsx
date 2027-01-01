import { useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { APP_SAVING_OFF, APP_TRIAL_NOTICE, type AppCandidate, type ExecutionSummary } from '@automate/core';
import { candidateContentUrl, refreshApps, useCandidate } from '../../api/mini-app-queries';
import { submitReview } from '../../api/verification-queries';
import { ds } from '../../design-system/tokens';
import { CURRENT_STEP_ID } from '../shared/current-step';
import { UntrustedText } from '../shared/untrusted-text';
import { FixApp, KeepApp, OutdatedApp } from './answer-app';
import { AppFrame } from './app-frame';
import { LoadProblem } from './load-problem';
import { IS_OPEN, useAppTrial, type TrialStage } from './use-app-trial';

export interface AppReviewProps {
  readonly execution: ExecutionSummary;
  /** Told when the person answers, and `false` when the answer was not saved. */
  readonly onActed?: (acted: boolean) => void;
  readonly onRetried?: (retryExecutionId: number) => void;
}

/** What the status line says. A failure gives its reason instead. */
function statusOf(stage: TrialStage, message: string): string {
  if (stage === 'checking') return 'Checking that it opens…';
  return stage === 'ready' ? 'It opened without errors.' : message;
}

/** Send the answer, and keep the page's focus and lists in step with it. */
function useAnswer({ execution, onActed, onRetried }: AppReviewProps) {
  const client = useQueryClient();
  const send = async (request: Parameters<typeof submitReview>[1]): Promise<void> => {
    onActed?.(true);
    try {
      const { retryExecutionId } = await submitReview(execution.id, request);
      if (retryExecutionId !== null) onRetried?.(retryExecutionId);
      void refreshApps(client);
    } catch (cause) { onActed?.(false); throw cause; }
  };
  return { keep: (appName: string) => send({ verdict: 'accepted', appName }), reject: (feedback: string) => send({ verdict: 'rejected', feedback }) };
}

/** A candidate, tried here and then answered. Nothing starts before **Try it**. */
function Trial({ candidate, ...props }: AppReviewProps & { readonly candidate: AppCandidate }) {
  const { execution } = props;
  const { stage, attempt, message, notice, allowed, store, events, open } = useAppTrial(execution.id, candidate);
  const { keep, reject } = useAnswer(props);
  const heading = useRef<HTMLHeadingElement>(null);
  const start = (): void => { open(); heading.current?.focus(); };
  const shown = IS_OPEN.includes(stage);
  return <>
    <h2 ref={heading} id={CURRENT_STEP_ID} tabIndex={-1} className={ds.panelTitle}><UntrustedText value={candidate.name} /></h2>
    {candidate.app ? <p className={ds.smallMuted}>A new version of <UntrustedText value={candidate.app.name} /></p> : null}
    <p className={ds.wrapText}><UntrustedText value={candidate.summary} /></p>
    {shown ? <div className={ds.stackTight}><p className={ds.fieldLabel}>{APP_TRIAL_NOTICE}</p>{allowed ? null : <p className={ds.small}>{APP_SAVING_OFF}</p>}
      <div className={ds.appTrial}><AppFrame key={attempt} src={candidateContentUrl(execution.id)} title={`Trial of ${candidate.name}`} store={store} className={ds.appTrialFrame} {...events} /></div></div> : null}
    <p role="status" className={stage === 'ready' ? ds.successText : stage === 'checking' ? ds.smallMuted : ds.dangerText}>{statusOf(stage, message)}</p>
    {notice ? <p role="alert" className={ds.small}>{notice}</p> : null}
    {candidate.outdated ? <OutdatedApp appDeleted={candidate.app === null} onReject={reject} /> : null}
    {stage === 'closed' ? <div><button type="button" className={candidate.outdated ? ds.btnPlain : ds.btnMain} onClick={start}>Try it</button></div> : null}
    {stage === 'unreachable' || stage === 'unrecorded' ? <div><button type="button" className={candidate.outdated ? ds.btnPlain : ds.btnMain} onClick={start}>Try again</button></div> : null}
    {stage === 'failed' && !candidate.outdated ? <FixApp onReject={reject} onCheckAgain={start} /> : null}
    {stage === 'ready' && !candidate.outdated ? <KeepApp name={candidate.app?.name ?? candidate.name} onKeep={keep} onReject={reject} /> : null}
  </>;
}

/** The app a run made, waiting for the person. History's **Needs you** links land here. */
export function AppReviewSection(props: AppReviewProps) {
  const { data: candidate, error, refetch } = useCandidate(props.execution.id);
  return <section id="review" tabIndex={-1} className={ds.panel} aria-label="Your app">
    {candidate ? <Trial key={candidate.sha256} {...props} candidate={candidate} /> : error ? <LoadProblem what="The app" error={error} onRetry={() => void refetch()} /> : <p role="status" className={ds.smallMuted}>Loading the app…</p>}
  </section>;
}
