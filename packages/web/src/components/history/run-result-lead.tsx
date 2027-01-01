import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { describeRunFailure, isSavedCodeRun, providerProblemForCode, type ArtifactListResponse, type ConversationEvent, type ExecutionSummary, type RunFailure, type RunOutcomeInput, type RunRecord, type ScriptRun } from '@automate/core';
import { getRunTimeline } from '../../api/history-queries';
import { getRun, submitReview } from '../../api/verification-queries';
import { getAttempts } from '../../api/generation-queries';
import { ds } from '../../design-system/tokens';
import { AppResult } from '../apps/app-result';
import { AppReviewSection } from '../apps/app-review-section';
import { SendingNotice } from '../apps/sending-notice';
import { ArtifactList } from '../artifacts/artifact-list';
import { needsOutcomePanel } from '../artifacts/no-outputs-panel';
import { AssistantMessage } from '../conversation/assistant-message';
import { joinAssistantText } from '../conversation/conversation-view';
import { EmptyTableNotices, ResultEvidencePanel, type EvidenceState } from '../evidence/result-evidence-panel';
import { isGenerationRun } from '../generation/generation-section';
import { ReviewPanel } from '../review/review-panel';
import { SaveOffer } from '../saved/save-offer';
import { CURRENT_STEP_ID } from '../shared/current-step';
import { CodeProblems, useRefusedCode, type RefusedCode } from '../verification/code-problems';
import { RunAgainButton } from './run-again-button';
import { RunOutcomePanel } from './run-outcome-panel';

const RESULT_STATUSES = new Set<ExecutionSummary['status']>(['completed', 'awaiting_review', 'failed', 'aborted', 'rejected']);
/** The states a succeeded script run can reach: only these have counts and an account to show. */
const JUDGED_STATUSES = new Set<ExecutionSummary['status']>(['awaiting_review', 'completed', 'rejected']);
type Settled = Extract<ConversationEvent, { type: 'generation_settled' }>;

export interface RunResultLeadProps {
  readonly execution: ExecutionSummary;
  readonly events: readonly ConversationEvent[];
  readonly artifacts?: ArtifactListResponse;
  readonly record?: RunRecord;
  /** The record could not be loaded, so nothing measured can be shown. */
  readonly recordFailed?: boolean;
  /** Told when the person answers, so that focus follows to the next panel; `false` when the answer was not saved. */
  readonly onActed?: (acted: boolean) => void;
  readonly onRetried?: (retryExecutionId: number) => void;
  /** Words already in the retry form, when the person asked for another way at the approval. */
  readonly guidance?: string;
}

/** Explain a run that did not end well, or that made less than it said it would. */
function useFailure({ execution, events, artifacts, record }: RunResultLeadProps, run: ScriptRun | undefined, rulesBroken: boolean): RunFailure | null {
  const settled = [...events].reverse().find((event): event is Settled => event.type === 'generation_settled');
  const attempts = useQuery({ queryKey: ['generation-attempts', execution.id], queryFn: () => getAttempts(execution.id), enabled: !!settled });
  if (!['failed', 'aborted', 'rejected'].includes(execution.status) && !(run && needsOutcomePanel(run, artifacts))) return null;
  const missing = artifacts?.discrepancies.find((entry) => entry.kind === 'missing')?.count ?? 0;
  const scriptRun: RunOutcomeInput | null = run ? { status: run.status, exitCode: run.exitCode, limitBreached: run.limitBreached, manifestPresent: run.manifestPresent, declaredOutputCount: run.declaredOutputCount, missingDeclaredCount: missing } : null;
  return describeRunFailure({ status: execution.status, errorCode: execution.error?.code ?? record?.execution.errorCode ?? null, errorMessage: execution.error?.message ?? record?.execution.errorMessage ?? null, correlationId: execution.error?.correlationId ?? null, scriptRun, artifacts: artifacts?.artifacts ?? [], checks: record?.checks ?? null, generation: settled ? { summary: settled.summary, attempts: attempts.data?.attempts ?? [] } : null, reviewFeedback: record?.personWords.reviewFeedback ?? null, rulesBroken });
}

/** The way to run the task again from its latest run, or links to the runs that already came from this one. */
function useRunAgain({ execution, record, guidance }: RunResultLeadProps, refused: RefusedCode | null): ReactNode {
  const latest = useQuery({ queryKey: ['run-timeline', execution.taskId, 'latest'], queryFn: () => getRunTimeline(execution.taskId), enabled: RESULT_STATUSES.has(execution.status) });
  if (!record) return null;
  const again = <RunAgainButton taskId={execution.taskId} executionId={execution.id} uploadIds={record.inputs.map((input) => input.id)} savedCode={isSavedCodeRun(record.reuse?.kind)} connectionExplained={providerProblemForCode(execution.error?.code ?? record.execution.errorCode ?? null) !== undefined} {...(guidance === undefined ? {} : { initialGuidance: guidance })} {...(refused ? { anotherWay: refused.anotherWay } : {})} />;
  // Another attempt at an app sends the app's file, so it says so first (UX-063).
  if (latest.data?.items[0]?.id === execution.id) return record.app ? <div className={ds.stackTight}><SendingNotice />{again}</div> : again;
  return record.chain.next.length ? record.chain.next.map((next) => <Link key={next.id} className={ds.historyLink} to="/tasks/$taskId/runs/$executionId" params={{ taskId: String(execution.taskId), executionId: String(next.id) }}>Run {next.runNumber} came from this run</Link>) : null;
}

/** The record as evidence. One read before the run settled says nothing yet, so it counts as loading. */
function evidenceOf({ execution, record, recordFailed }: RunResultLeadProps): { evidence: EvidenceState; account: readonly string[] | null | 'loading' } {
  if (record && record.execution.status === execution.status) return { evidence: record.evidence, account: record.scriptAccount };
  return recordFailed ? { evidence: { status: 'unavailable', reason: 'internal', facts: { version: 1, inputs: [], outputs: [] } }, account: 'loading' } : { evidence: 'loading', account: 'loading' };
}

/** The question under the evidence. It can always be answered, whatever could be measured. */
function ReviewQuestion({ execution, events, onActed, onRetried }: RunResultLeadProps) {
  const review: Parameters<typeof ReviewPanel>[0]['onReview'] = async (verdict, feedback) => {
    onActed?.(true);
    try { return await submitReview(execution.id, { verdict, ...(feedback === undefined ? {} : { feedback }) }); }
    catch (cause) { onActed?.(false); throw cause; }
  };
  return <div id="review" tabIndex={-1}><ReviewPanel onReview={review} savedCode={events.some((event) => event.type === 'reuse_started')} taskId={execution.taskId} executionId={execution.id} {...(onRetried ? { onRetried } : {})} /></div>;
}

/** Whether the run handed over an app. Such a run has no script, no files, and no evidence. */
const madeApp = (events: readonly ConversationEvent[]): boolean => events.some((event) => event.type === 'app_submitted' && event.passed);

/** Lead a settled run with what it made, what was counted, and the one thing to do next. */
export function RunResultLead(props: RunResultLeadProps) {
  const { execution, events, artifacts } = props;
  const ran = events.some((event) => event.type === 'run_finished');
  const run = useQuery({ queryKey: ['script-run', execution.id], queryFn: () => getRun(execution.id), enabled: ran });
  const refused = useRefusedCode(execution, events);
  const savedCode = isSavedCodeRun(props.record?.reuse?.kind);
  const failure = useFailure(props, run.data, refused !== null && !savedCode);
  const again = useRunAgain(props, refused);
  if (!RESULT_STATUSES.has(execution.status)) return null;
  const reviewing = execution.status === 'awaiting_review';
  const completed = execution.status === 'completed';
  if (madeApp(events) && reviewing) return <AppReviewSection execution={execution} {...(props.onActed ? { onActed: props.onActed } : {})} {...(props.onRetried ? { onRetried: props.onRetried } : {})} />;
  // A script's result has its run; without either event the transcript is still on its way, so the question waits.
  if (reviewing && !ran) return <p role="status" className={ds.smallMuted}>Loading the result…</p>;
  if (madeApp(events) && completed) return <AppResult app={props.record?.execution.status === 'completed' ? props.record.app : undefined} />;
  const offerExpected = completed && ran && !events.some((event) => event.type === 'reuse_started');
  const reply = !isGenerationRun(events) && completed ? joinAssistantText([...events].sort((a, b) => a.seq - b.seq)).filter((event) => event.type === 'assistant_text').at(-1) : undefined;
  const judged = ran && JUDGED_STATUSES.has(execution.status);
  const { evidence, account } = evidenceOf(props);
  return <>
    {completed ? <SaveOffer executionId={execution.id} expected={offerExpected} runAgain={failure ? null : again} /> : null}
    <section className={reviewing ? ds.panel : ds.section} aria-label="Result"><h2 {...(offerExpected ? {} : { id: CURRENT_STEP_ID, tabIndex: -1 })} className={ds.panelTitle}>Result</h2>
      {judged ? <EmptyTableNotices evidence={evidence} /> : null}
      {artifacts && judged ? <ResultEvidencePanel list={artifacts} evidence={evidence} account={account} /> : artifacts?.artifacts.length ? <ArtifactList list={artifacts} /> : null}
      {reply?.type === 'assistant_text' ? <section><h3 className={ds.subheading}>Answer</h3><AssistantMessage text={reply.text} /></section> : null}
      {failure ? <RunOutcomePanel failure={failure} retry={again} reviewing={reviewing} executionId={execution.id} artifacts={artifacts} errorOutput={run.data?.status === 'failed' && run.data.exitCode !== 0 && !run.data.limitBreached ? run.data.stderr : null}>{refused ? <CodeProblems refused={refused} /> : null}</RunOutcomePanel> : null}
      {reviewing ? <ReviewQuestion {...props} /> : null}
    </section>
  </>;
}
