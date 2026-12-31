import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatDurationMs, type ConversationEvent, type ExecutionSummary } from '@automate/core';
import { getTask } from '../../api/task-queries';
import { ds } from '../../design-system/tokens';
import { ConversationView } from '../conversation/conversation-view';
import { DeleteTaskButton } from './delete-task-button';
import { LineageRail } from './lineage-rail';
import { RunRecordPanel } from './run-record-panel';
import { TaskInputs } from './task-inputs';

/** "Run 1 · 1 minute 52 seconds · Cost $0.0412". */
function runFacts(execution: ExecutionSummary, runNumber: number | undefined): string {
  return [runNumber === undefined ? null : `Run ${runNumber}`, execution.durationMs === null ? 'Not finished yet' : formatDurationMs(execution.durationMs), execution.usage.costUsd === undefined ? null : `Cost $${execution.usage.costUsd.toFixed(4)}`].filter(Boolean).join(' · ');
}

/** "2 turns · 12 input tokens · 4 output tokens", or null when the AI service reported none. */
function usageCounts({ turns, inputTokens, outputTokens }: ExecutionSummary['usage']): string | null {
  return [turns === undefined ? null : `${turns} turns`, inputTokens === undefined ? null : `${inputTokens} input tokens`, outputTokens === undefined ? null : `${outputTokens} output tokens`].filter(Boolean).join(' · ') || null;
}

/** One fold inside the fold. It can be linked to by id. */
function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <details id={id} tabIndex={-1}><summary className={ds.foldSummary}>{title}</summary><div className={ds.foldBody}>{children}</div></details>;
}

export interface MoreAboutRunProps {
  readonly taskId: number;
  readonly execution: ExecutionSummary;
  readonly events: readonly ConversationEvent[];
  readonly runNumber?: number;
  /** Files the run was given; null while that is not known yet. */
  readonly inputCount: number | null;
  /** The question already shown in the current panel, so that it is asked once. */
  readonly openClarificationId?: number;
  readonly technical: boolean;
  onTechnicalChange(on: boolean): void;
}

/** Everything about a run that is not needed to decide, in one fold at the end of the page. */
export function MoreAboutRun({ taskId, execution, events, runNumber, inputCount, openClarificationId, technical, onTechnicalChange }: MoreAboutRunProps) {
  const task = useQuery({ queryKey: ['task', String(taskId)], queryFn: () => getTask(taskId) });
  const usage = usageCounts(execution.usage);
  return <details id="more-about-run"><summary className={ds.foldSummary}>More about this run</summary><div className={ds.moreBody}>
    <p className={ds.smallMuted}>{runFacts(execution, runNumber)}</p>
    <div>
      <Section id="what-you-asked" title="What you asked"><p className={ds.historyPrompt}>{task.data?.task.description}</p><TaskInputs taskId={taskId} /></Section>
      <Section id="run-record-details" title="How this run was made"><RunRecordPanel executionId={execution.id} /></Section>
      <Section id="transcript" title="Conversation"><ConversationView events={events} inputCount={inputCount} executionId={execution.id} openClarificationId={openClarificationId} /></Section>
      <Section id="other-runs" title="Other runs of this task"><LineageRail taskId={taskId} currentExecutionId={execution.id} /></Section>
    </div>
    <label className={ds.optionRow}><input type="checkbox" role="switch" className={ds.optionInput} checked={technical} aria-checked={technical} onChange={(event) => onTechnicalChange(event.target.checked)} /><span className={ds.small}>Show technical details</span></label>
    {technical && usage ? <p className={ds.smallMuted}>{usage}</p> : null}
    {task.data ? <p><DeleteTaskButton task={task.data.task} counts={task.data.counts} /></p> : null}
  </div></details>;
}
