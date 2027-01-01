import { useEffect, useRef, useState } from 'react';
import { describeRunState } from '@automate/core';
import { useQueryClient } from '@tanstack/react-query';
import { ConnectionIndicator } from '../conversation/connection-indicator';
import { WaitingPanel, openClarificationId } from '../conversation/waiting-panel';
import { WorkingPanel } from '../conversation/working-panel';
import { GenerationSection } from '../generation/generation-section';
import { GateSection, useRunArtifacts } from '../verification/gate-section';
import { useExecutionStream } from '../../api/use-execution-stream';
import { useRunRecord } from '../../api/history-queries';
import { ds } from '../../design-system/tokens';
import { revealSection, useFocusAfterAction } from '../shared/current-step';
import { TechnicalDetailsContext, useTechnicalDetails } from '../shared/use-technical-details';
import { MoreAboutRun } from './more-about-run';
import { RunLine } from './run-line';
import { RunResultLead } from './run-result-lead';

/** Follow links such as `#transcript` into a fold: once the run is on screen, and when the address changes. */
function useSectionLinks(ready: boolean): void {
  useEffect(() => {
    const follow = () => { const id = window.location.hash.slice(1); if (['transcript', 'review', 'checks'].includes(id)) revealSection(id); };
    window.addEventListener('hashchange', follow);
    follow();
    return () => window.removeEventListener('hashchange', follow);
  }, [ready]);
}

/** Read the record again whenever the run moves on: it holds what was counted and what the script said. */
function useFreshRecord(executionId: number, status: string | undefined): void {
  const client = useQueryClient();
  const seen = useRef(status);
  useEffect(() => {
    if (seen.current !== undefined && seen.current !== status) void client.invalidateQueries({ queryKey: ['run-record', executionId] });
    seen.current = status;
  }, [client, executionId, status]);
}

/** One run: where it is, the panel that needs attention now, its result, and one fold with the rest. */
export function RunView({ taskId, executionId }: { taskId: string; executionId: number }) {
  const stream = useExecutionStream(executionId); const client = useQueryClient();
  const { execution, events } = stream;
  // The same per-task number the Runs list shows, never the database id: "Run 2" must mean the second run.
  const { data: record, isError: recordFailed } = useRunRecord(executionId);
  const runNumber = record?.execution.runNumber;
  // Null until the record is here, so a run without a file never says it is writing code.
  const inputCount = record ? record.inputs.length : null;
  const artifacts = useRunArtifacts(execution, events);
  const [technical, onTechnicalChange] = useTechnicalDetails();
  const [anotherWay, setAnotherWay] = useState<string | null>(null);
  const moveFocus = useFocusAfterAction(execution?.status);
  // Asking for another way goes to the filled form, which takes the focus itself.
  const asked = useRef(false);
  const onActed = (acted: boolean) => moveFocus(acted && !asked.current);
  const onAnotherWay = (words: string | null) => { asked.current = words !== null; setAnotherWay(words); };
  useSectionLinks(!!execution);
  useFreshRecord(executionId, execution?.status);
  const working = execution?.status === 'pending' || execution?.status === 'generating';
  return <TechnicalDetailsContext.Provider value={technical}><div className={ds.runPage}>
    <div className={ds.row}>
      {execution ? <RunLine status={execution.status} errorCode={execution.error?.code} runNumber={runNumber} inputCount={inputCount} /> : <p className={ds.smallMuted}>Loading this run…</p>}
      {stream.connection === 'reconnecting' || stream.connection === 'offline' ? <ConnectionIndicator state={stream.connection} onRetry={stream.retry} /> : null}
    </div>
    {stream.error ? <p className={ds.dangerText} role="alert">{stream.error}</p> : null}
    {execution ? <>
      {working ? <WorkingPanel title={describeRunState({ status: execution.status, inputCount }).label} execution={execution}><GenerationSection execution={execution} events={events} /></WorkingPanel> : null}
      {execution.status === 'waiting' ? <WaitingPanel execution={execution} events={events} /> : null}
      <RunResultLead execution={execution} events={events} artifacts={artifacts} record={record} recordFailed={recordFailed} onActed={onActed} onRetried={() => { for (const key of [['task', taskId], ['run-timeline', Number(taskId)]]) void client.invalidateQueries({ queryKey: key }); }} {...(anotherWay === null ? {} : { guidance: anotherWay })} />
      <GateSection execution={execution} events={events} onActed={onActed} onAnotherWay={onAnotherWay} />
      <MoreAboutRun taskId={Number(taskId)} execution={execution} events={events} runNumber={runNumber} inputCount={inputCount} openClarificationId={openClarificationId(execution, events)} technical={technical} onTechnicalChange={onTechnicalChange} />
    </> : null}
  </div></TechnicalDetailsContext.Provider>;
}
