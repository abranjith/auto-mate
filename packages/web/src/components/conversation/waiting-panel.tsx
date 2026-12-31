import type { ConversationEvent, ExecutionSummary } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { CURRENT_STEP_ID } from '../shared/current-step';
import { ClarificationEvent } from './clarification-event';
import { RunControls } from './run-controls';

/** The question the run stopped for, or undefined before its event arrives. */
export function openClarificationId(execution: ExecutionSummary | null, events: readonly ConversationEvent[]): number | undefined {
  if (execution?.status !== 'waiting') return undefined;
  return events.filter((event) => event.type === 'clarification_requested').at(-1)?.clarificationId;
}

/** The current panel while a run waits for an answer: the question itself, not a pointer to it. */
export function WaitingPanel({ execution, events }: { execution: ExecutionSummary; events: readonly ConversationEvent[] }) {
  const id = openClarificationId(execution, events);
  return <section className={ds.panel} aria-label="A question for you">
    <h2 id={CURRENT_STEP_ID} tabIndex={-1} className={ds.panelTitle}>Auto-Mate has a question</h2>
    <p>The run goes on when you answer. Nothing runs while it waits.</p>
    {id === undefined ? <p className={ds.smallMuted}>Loading the question…</p> : <ClarificationEvent key={id} executionId={execution.id} clarificationId={id} />}
    <RunControls execution={execution} />
  </section>;
}
