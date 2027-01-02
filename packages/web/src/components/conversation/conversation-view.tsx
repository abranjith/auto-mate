import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { describeEarlierApproval, describeLibraryStep, describeRunState, formatBytes, isTerminal, providerProblemForCode, type ConversationEvent } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { ToolCallCard } from './tool-call-card';
import { TurnSummary } from './turn-summary';
import { ClarificationEvent } from './clarification-event';
import { DisclosureReceipt } from '../disclosure/disclosure-receipt';
import { CodeVersionCard } from '../generation/code-version-card';
import { TestRunEvent } from '../generation/test-run-event';
import { describeRunStatus } from '../execution/run-result';
import { useShowTechnical } from '../shared/use-technical-details';
const AssistantMessage = lazy(() =>
  import('./assistant-message').then((module) => ({
    default: module.AssistantMessage,
  })),
);

/** Say why a run stopped. A provider's own words appear only with technical details on, and not from runs that stored them as the message. */
function FailureLine({ error, technical }: { readonly error: Extract<ConversationEvent, { type: 'failed' }>['error']; readonly technical: boolean }) {
  const problem = providerProblemForCode(error.code);
  return <div className={ds.statusDanger}>
    <p>{problem ? `${problem.headline} ${problem.message}` : error.message}</p>
    {technical && error.detail ? <pre className={ds.outputTail}>{error.detail}</pre> : null}
  </div>;
}

type ToolFinished = Extract<ConversationEvent, { type: 'tool_finished' }>;
type ArtifactsRegistered = Extract<ConversationEvent, { type: 'artifacts_registered' }>;

/** Whether an event is useful only when someone asks to see the app's steps. */
export function isTechnicalEvent(event: ConversationEvent): boolean {
  switch (event.type) {
    case 'tool_started': case 'tool_finished': case 'turn_finished': case 'clarification_answered': case 'runtime_prepared': case 'failed': return true;
    case 'user_prompt': case 'assistant_text': case 'state_changed': case 'clarification_requested': case 'disclosure_sent': case 'code_version_sealed': case 'test_run_finished': case 'generation_settled': case 'verification_finished': case 'approval_decided': case 'run_finished': case 'review_decided': case 'artifacts_registered': case 'task_saved': case 'reuse_started': case 'app_submitted': case 'app_saved': case 'library_step': return false;
    default: return event satisfies never;
  }
}

/** The transcript line for a registration: numbers only, in words. */
export function describeRegistration(event: Pick<ArtifactsRegistered, 'artifactCount' | 'undeclaredCount' | 'unregisteredOutputCount'>): string {
  const files = (count: number) => `${count} file${count === 1 ? '' : 's'}`;
  const kept = event.artifactCount === 0 ? 'No output files were kept.' : `Kept ${files(event.artifactCount)} from this run${event.undeclaredCount > 0 ? `, ${event.undeclaredCount} of them not listed by the script` : ''}.`;
  return event.unregisteredOutputCount > 0 ? `${kept} ${files(event.unregisteredOutputCount)} could not be kept.` : kept;
}
/** The transcript line for an app the AI handed over. */
export function describeSubmission(event: Pick<Extract<ConversationEvent, { type: 'app_submitted' }>, 'passed' | 'problemCount' | 'byteSize'>): string {
  if (event.passed) return `The AI made an app (${formatBytes(event.byteSize)}).`;
  return `The app had ${event.problemCount === 1 ? '1 problem' : `${event.problemCount} problems`}, so it went back to the AI.`;
}
function assertNever(value: never): never {
  throw new Error(`Unknown conversation event: ${JSON.stringify(value)}`);
}

type AssistantText = Extract<ConversationEvent, { type: 'assistant_text' }>;
type StateChanged = Extract<ConversationEvent, { type: 'state_changed' }>;

/**
 * The agent's reply streams in as several `assistant_text` events. Consecutive
 * ones are one message: rendering each chunk as its own bubble split sentences
 * mid-word across six boxes.
 */
export function joinAssistantText(ordered: readonly ConversationEvent[]): ConversationEvent[] {
  const joined: ConversationEvent[] = [];
  for (const event of ordered) {
    const previous = joined.at(-1);
    if (event.type === 'assistant_text' && previous?.type === 'assistant_text') {
      joined[joined.length - 1] = { ...previous, text: `${previous.text}${event.text}` } satisfies AssistantText;
    } else joined.push(event);
  }
  return joined;
}

/** "Writing code", "Checking the code", "Run ended: Didn't finish" — the phase in words, not the state machine. */
export function describeStateChange(event: Pick<StateChanged, 'to'>, inputCount?: number | null): string {
  const label = describeRunState({ status: event.to, inputCount }).label;
  return isTerminal(event.to) ? `Run ended: ${label}` : label;
}

/** Ordered, exhaustive rendering of the durable transcript. */
export function ConversationView({
  events,
  executionId,
  openClarificationId,
  inputCount,
}: {
  events: readonly ConversationEvent[];
  executionId?: number;
  /** A question the page already asks in its current panel. */
  openClarificationId?: number;
  /** Files the run was given; null while that is not known yet. */
  inputCount?: number | null;
}) {
  const technical = useShowTechnical();
  const viewport = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(true);
  const ordered = useMemo(
    () => joinAssistantText([...events].sort((a, b) => a.seq - b.seq)),
    [events],
  );
  const finishes = useMemo(
    () =>
      new Map(
        ordered
          .filter(
            (event): event is ToolFinished => event.type === 'tool_finished',
          )
          .map((event) => [event.callId, event]),
      ),
    [ordered],
  );
  const starts = useMemo(
    () =>
      new Set(
        ordered
          .filter((event) => event.type === 'tool_started')
          .map((event) => event.callId),
      ),
    [ordered],
  );
  useEffect(() => {
    if (pinned && viewport.current)
      viewport.current.scrollTop = viewport.current.scrollHeight;
  }, [ordered.length, pinned]);
  const scroll = () => {
    const node = viewport.current;
    if (node)
      setPinned(node.scrollHeight - node.scrollTop - node.clientHeight < 80);
  };
  const latest = () => {
    const node = viewport.current;
    if (node) {
      node.scrollTop = node.scrollHeight;
      setPinned(true);
    }
  };
  if (!ordered.length)
    return (
      <div className={ds.card}>
        The conversation will appear here when the run starts.
      </div>
    );
  if (!technical && ordered.every(isTechnicalEvent)) return <div className={ds.card}>Nothing to show yet. Turn on technical details to see the app&apos;s steps.</div>;
  return (
    <div>
      <div ref={viewport} className={ds.conversation} onScroll={scroll}>
        {ordered.map((event) => {
          if (!technical && isTechnicalEvent(event)) return null;
          switch (event.type) {
            case 'user_prompt':
              return (
                <p key={event.seq} className={ds.userMessage}>
                  {event.text}
                </p>
              );
            case 'assistant_text':
              return (
                <Suspense
                  key={event.seq}
                  fallback={<p className={ds.eventLine}>Rendering response…</p>}
                >
                  <AssistantMessage text={event.text} />
                </Suspense>
              );
            case 'tool_started':
              return (
                <ToolCallCard
                  key={event.seq}
                  started={event}
                  finished={finishes.get(event.callId)}
                />
              );
            case 'tool_finished':
              return starts.has(event.callId) ? null : (
                <ToolCallCard key={event.seq} finished={event} />
              );
            case 'turn_finished':
              return <TurnSummary key={event.seq} event={event} />;
            case 'failed':
              return (
                <FailureLine key={event.seq} error={event.error} technical={technical} />
              );
            case 'state_changed':
              return (
                <p key={event.seq} className={ds.eventLine}>
                  {describeStateChange(event, inputCount)}
                </p>
              );
            case 'clarification_requested':
              if (event.clarificationId === openClarificationId) return <p key={event.seq} className={ds.eventLine}>Auto-Mate asked you a question. It is at the top of this page.</p>;
              return executionId ? <ClarificationEvent key={event.seq} executionId={executionId} clarificationId={event.clarificationId} /> : <p key={event.seq} className={ds.eventLine}>Clarification requested.</p>;
            case 'clarification_answered':
              return <p key={event.seq} className={ds.eventLine}>Clarification answered.</p>;
            case 'disclosure_sent':
              return executionId ? <DisclosureReceipt key={event.seq} executionId={executionId} event={event} /> : <p key={event.seq} className={ds.eventLine}>Disclosure sent to {event.provider} {event.model}.</p>;
            case 'code_version_sealed':
              return <CodeVersionCard key={event.seq} event={event} />;
            case 'test_run_finished':
              return <TestRunEvent key={event.seq} event={event} {...(executionId ? { executionId } : {})} />;
            case 'generation_settled':
              return <p key={event.seq} className={ds.generationSettled}>{event.summary}</p>;
            // FEAT-107: counts and plain sentences only; findings, output, and feedback are fetched over REST.
            case 'verification_finished':
              return <p key={event.seq} className={event.status === 'passed' ? ds.verdictPassed : ds.verdictBlocked}>{event.summary} Checked against {event.runtimeDescription}.</p>;
            case 'approval_decided':
              return <p key={event.seq} className={ds.eventLine}>{event.approvedEarlierAt ? describeEarlierApproval(event.approvedEarlierAt) : event.decision === 'approved' ? `You chose to run it${event.acknowledgedWarnings ? ', having read the warnings' : ''}.` : 'You cancelled the run.'}</p>;
            case 'run_finished':
              return <p key={event.seq} className={event.status === 'succeeded' ? ds.verdictPassed : ds.verdictBlocked}>{describeRunStatus({ status: event.status, exitCode: event.exitCode })}{event.declaredOutputCount === null ? '' : ` It declared ${event.declaredOutputCount} output${event.declaredOutputCount === 1 ? '' : 's'} and wrote ${event.producedOutputCount ?? 0}.`}</p>;
            case 'review_decided':
              return <p key={event.seq} className={ds.eventLine}>{event.verdict === 'accepted' ? 'You accepted the result.' : `You said the result was wrong${event.retryExecutionId === null ? '.' : '; a new run is trying again with your feedback.'}`}</p>;
            case 'runtime_prepared':
              return <p key={event.seq} className={ds.eventLine}>Python {event.pythonVersion} is ready with {event.packageCount} packages.</p>;
            // FEAT-109: counts only; the files themselves are listed and shown below the transcript.
            case 'artifacts_registered':
              return <p key={event.seq} className={ds.eventLine}>{describeRegistration(event)}</p>;
            case 'task_saved':
              return <p key={event.seq} className={ds.eventLine}>Saved as {event.name} (revision {event.revisionNumber}).</p>;
            // FEAT-125: sizes and counts only. The app is shown in its frame, never here.
            case 'app_submitted':
              return <p key={event.seq} className={ds.eventLine}>{describeSubmission(event)}</p>;
            case 'app_saved':
              return <p key={event.seq} className={ds.eventLine}>You kept the app as version {event.versionNumber}.</p>;
            // FEAT-123: names and the app's own words only.
            case 'library_step':
              return <p key={event.seq} className={ds.eventLine}>{describeLibraryStep(event)}</p>;
            case 'reuse_started':
              return <p key={event.seq} className={ds.eventLine}>Running saved task {event.templateName} (revision {event.revisionNumber}) as of {event.asOfDate} in {event.timeZone}. {event.asOfNotRecorded ? 'The earlier run did not record its as-of date.' : null}</p>;
            default:
              return assertNever(event);
          }
        })}
      </div>
      {!pinned ? (
        <button type="button" className={ds.btnGhost} onClick={latest}>
          Jump to latest
        </button>
      ) : null}
    </div>
  );
}
