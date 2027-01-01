import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ApprovalRequest, ApprovalResponse, ArtifactListResponse, ConversationEvent, ExecutionSummary, RunIntentResponse, VerificationReport as Report } from '@automate/core';
import { decideApproval, getIntent, getVerification } from '../../api/verification-queries';
import { getArtifacts } from '../../api/artifact-queries';
import { ds } from '../../design-system/tokens';
import { WorkingPanel } from '../conversation/working-panel';
import { RunProgress } from '../execution/run-progress';
import { BlockingFindings } from './blocking-findings';
import { RunIntentPanel } from './run-intent-panel';

/** Server calls the gate makes; injectable for tests. */
export interface GateApi {
  readonly getVerification: (executionId: number) => Promise<Report>;
  readonly getIntent: (executionId: number) => Promise<RunIntentResponse>;
  readonly decideApproval: (executionId: number, request: ApprovalRequest) => Promise<ApprovalResponse>;
}
const DEFAULT_API: GateApi = { getVerification, getIntent, decideApproval };
const STALE_NOTICE = 'Something about this run changed while the page was open, so it was loaded again. Read it once more before you choose.';

interface Loaded<T> { readonly value: T | undefined; readonly failed: boolean; retry(): void }

/** Load one resource whenever `key` changes. A failure is reported, and a value already on screen stays until a newer one arrives. */
function useLoaded<T>(enabled: boolean, key: string, load: () => Promise<T>): Loaded<T> {
  const [loaded, setLoaded] = useState<{ key: string; value?: T; failed: boolean }>();
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void load().then((value) => { if (live) setLoaded({ key, value, failed: false }); }, () => { if (live) setLoaded((old) => ({ key, ...(old?.key === key ? { value: old.value } : {}), failed: true })); });
    return () => { live = false; };
    // `load` is recreated each render on purpose: `key` and `nonce` alone decide when to fetch.
  }, [enabled, key, nonce]);
  const current = enabled && loaded?.key === key ? loaded : undefined;
  return { value: current?.value, failed: current?.failed ?? false, retry: () => { setLoaded((old) => (old ? { ...old, failed: false } : old)); setNonce((count) => count + 1); } };
}

const count = (events: readonly ConversationEvent[], type: ConversationEvent['type']) => events.filter((event) => event.type === type).length;

/** Load registered outputs after a run settles, and again after a later registration receipt. They are cached, so a favorite marked elsewhere on the page shows here too. */
export function useRunArtifacts(execution: ExecutionSummary | null | undefined, events: readonly ConversationEvent[]): ArtifactListResponse | undefined {
  const ran = count(events, 'run_finished');
  const registered = count(events, 'artifacts_registered');
  return useQuery({ queryKey: ['artifacts', execution?.id, ran, registered], queryFn: () => getArtifacts(execution!.id), enabled: !!execution && ran > 0 }).data;
}

/** The clock behind "so far", ticking only while the script runs. */
function useNow(ticking: boolean, fixed: number | undefined): number {
  const [now, setNow] = useState(() => fixed ?? Date.now());
  useEffect(() => {
    if (!ticking || fixed !== undefined) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [ticking, fixed]);
  return now;
}

/** Why the code is being checked a second time, in the person's terms. */
function RuntimeChanged({ changes }: { changes: readonly string[] }) {
  return changes.length ? <div className={ds.noteWarning}><p>Python or a package changed since the last check, so Auto-Mate is checking the code again before it runs.</p><ul className={ds.bullets}>{changes.map((change) => <li key={change}>{change}.</li>)}</ul></div> : null;
}

interface GateProps { readonly execution: ExecutionSummary; readonly events: readonly ConversationEvent[]; readonly api: GateApi; readonly onActed: (acted: boolean) => void; readonly onAnotherWay?: (words: string | null) => void }

/** The approval step: load what the person approves, show it, and send their answer with its digest. */
function ApprovalStep({ execution, events, api, onActed, onAnotherWay, onRuntimeChanges }: GateProps & { onRuntimeChanges: (changes: readonly string[]) => void }) {
  const key = `${execution.id}:${count(events, 'verification_finished')}`;
  const intent = useLoaded(true, key, () => api.getIntent(execution.id));
  const report = useLoaded(true, key, () => api.getVerification(execution.id));
  const [stale, setStale] = useState(false);
  const data = intent.value;
  if (!data) return <section className={ds.panel} aria-label="Review before running">{intent.failed ? <><p role="alert">What this run will do could not be loaded.</p><div><button type="button" className={ds.btnPlain} onClick={intent.retry}>Try again</button></div></> : <p className={ds.textMuted}>Loading what this run will do…</p>}</section>;
  const decide = async (decision: ApprovalRequest['decision'], acknowledgedWarnings: boolean) => {
    onActed(true);
    try {
      const response = await api.decideApproval(execution.id, { intentDigest: data.intentDigest, decision, acknowledgedWarnings });
      onRuntimeChanges(response.outcome === 'reverify' ? response.runtimeChanges : []);
      return response;
    } catch (cause) { onActed(false); throw cause; }
  };
  return <RunIntentPanel key={data.intentDigest} data={data} report={report.value} reportFailed={report.failed} onRetryReport={report.retry} onStale={() => { setStale(true); intent.retry(); }} onDecide={decide} {...(onAnotherWay ? { onAnotherWay } : {})} {...(stale ? { notice: STALE_NOTICE } : {})} />;
}

/** Why the checks stopped a run that failed at them; nothing for a run that failed later. */
function BlockedStep({ execution, events, api }: Omit<GateProps, 'onActed' | 'onAnotherWay'>) {
  const report = useLoaded(true, `${execution.id}:${count(events, 'verification_finished')}`, () => api.getVerification(execution.id));
  if (report.value) return report.value.status === 'passed' ? null : <BlockingFindings report={report.value} />;
  return report.failed ? <p role="alert">What the checks found could not be loaded. <button type="button" className={ds.linkButton} onClick={report.retry}>Try again</button></p> : null;
}

/**
 * The gate's part of a run: checking, the approval, the run in progress, and
 * what stopped it, each shown only when it applies. The review belongs to the
 * result it asks about, in `RunResultLead`.
 */
export function GateSection({ execution, events, onActed = () => undefined, onAnotherWay, api = DEFAULT_API, now: fixedNow }: { execution: ExecutionSummary; events: readonly ConversationEvent[]; onActed?: (acted: boolean) => void; /** Told the words to start from when the person asks for another way, and null for any other answer. */ onAnotherWay?: (words: string | null) => void; api?: GateApi; now?: number }) {
  const [changes, setChanges] = useState<readonly string[]>([]);
  const now = useNow(execution.status === 'executing', fixedNow);
  const gate = { execution, events, api, onActed, ...(onAnotherWay ? { onAnotherWay } : {}) };
  switch (execution.status) {
    case 'verifying': return <WorkingPanel title="Checking the code" execution={execution}><RuntimeChanged changes={changes} /></WorkingPanel>;
    case 'awaiting_approval': return <ApprovalStep {...gate} onRuntimeChanges={setChanges} />;
    case 'executing': return <RunProgress execution={execution} now={now} />;
    case 'failed': return count(events, 'verification_finished') > 0 ? <BlockedStep {...gate} /> : null;
    default: return null;
  }
}
