import { useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { SAMPLES, isTerminal, type ExecutionStatus, type Sample, type SetupState } from '@automate/core';
import { useSetupEvent } from '../../api/setup-queries';
import { usePrepareRuntime, useRuntimeStatus } from '../../api/runtime-queries';
import { ds } from '../../design-system/tokens';
import { useTaskDraft } from '../conversation/task-draft';
import { OptionList } from '../shared/option-list';
import { ReplaceQuestion } from '../shared/replace-question';
import { useOnce } from '../shared/use-once';

/** How each sample reads in the list. */
const DESCRIPTIONS: Readonly<Record<string, { readonly label: string; readonly description: string }>> = {
  potholes: { label: 'Pothole reports', description: 'Clean up a messy list and find repairs that waited too long.' },
  'shop-sales': { label: 'Shop sales', description: 'Chart the sales for each month and total them by category.' },
};
const OPTIONS = SAMPLES.map((sample) => {
  const text = DESCRIPTIONS[sample.id] ?? { label: sample.title, description: '' };
  return { id: sample.id, label: `${text.label}, ${sample.rowCount} rows`, description: [text.description, sample.expected].filter(Boolean).join(' ') };
});

/** Fetch a bundled sample as a file. */
async function fetchSample(sample: Sample): Promise<File> {
  const response = await fetch(`/samples/${sample.filename}`).catch(() => null);
  if (!response?.ok) throw new Error('The sample could not be loaded. Try again.');
  return new File([await response.blob()], sample.filename, { type: 'text/csv' });
}

type PythonState = 'ready' | 'preparing' | 'failed';

/** Whether Python is ready, being prepared, or could not be prepared. */
function usePython(): { readonly state: PythonState; retry(): void } {
  const status = useRuntimeStatus();
  const prepare = usePrepareRuntime();
  const { script, verify } = status.data ?? {};
  if (script?.ready && verify?.ready) return { state: 'ready', retry: () => undefined };
  const failed = prepare.isError || status.isError || script?.environment?.status === 'failed' || verify?.environment?.status === 'failed';
  const retry = (): void => {
    if (prepare.isPending) return;
    const kinds = (['script', 'verify'] as const).filter((kind) => !status.data?.[kind].ready);
    void (async () => { for (const kind of kinds) await prepare.mutateAsync(kind); })().catch(() => { /* The failed state says so. */ });
  };
  return { state: failed && !prepare.isPending ? 'failed' : 'preparing', retry };
}

/** Say where Python stands, joined to the button it holds back (UX-011). */
function PythonLine({ state, onRetry }: { readonly state: PythonState; readonly onRetry: () => void }) {
  if (state === 'ready') return <p id="python-state" role="status" className={ds.smallMuted}>Python is ready.</p>;
  if (state === 'failed') return <div className={ds.noteDanger} role="alert"><p id="python-state">Python could not be made ready. Check your internet connection.</p><button type="button" className={ds.btnPlainSmall} onClick={onRetry}>Try again</button></div>;
  return <div className={ds.fieldGroup}><p id="python-state" role="status">Getting Python ready. The first time needs the internet and can take several minutes. You can try the sample as soon as it is done.</p><progress className={ds.progress} aria-label="Getting Python ready" /></div>;
}

/** A link to the sample task that was already started. */
function StartedSample({ sampleTask }: { readonly sampleTask: NonNullable<SetupState['sampleTask']> }) {
  const over = sampleTask.status !== null && isTerminal(sampleTask.status as ExecutionStatus);
  return <p role="status">{over ? 'Your last sample is not accepted yet.' : 'You have a sample under way.'} <Link className={ds.linkButton} to="/tasks/$taskId" params={{ taskId: String(sampleTask.taskId) }}>Open it</Link></p>;
}

/**
 * Step 3 of setup: try a sample through the normal steps (UX-023).
 *
 * The file and its request are put on New task, and the person goes on from
 * there. Finishing without a sample always works.
 *
 * @param props.state Where setup stands, for a sample already started.
 * @returns The panel's content.
 * @example <SampleStep state={state} />
 */
export function SampleStep({ state }: { readonly state: SetupState }) {
  const draft = useTaskDraft();
  const navigate = useNavigate();
  const record = useSetupEvent();
  const python = usePython();
  const loading = useOnce();
  const finishing = useOnce();
  const [chosen, setChosen] = useState(SAMPLES[0]!.id);
  const [asking, setAsking] = useState(false);
  const load = (): void => void loading.run(async () => {
    const sample = SAMPLES.find(({ id }) => id === chosen)!;
    draft.loadSample(sample, await fetchSample(sample));
    await navigate({ to: '/new' });
  });
  const finish = (): void => void finishing.run(async () => { await record('finished'); await navigate({ to: '/new' }); });
  const error = loading.error ?? finishing.error;
  return <>
    <h2 className={ds.panelTitle} tabIndex={-1}>Try a sample</h2>
    <p>The names and numbers are made up. You&apos;ll go through the same steps as with your own file.</p>
    {state.sampleTask && !state.steps.some(({ id, done }) => id === 'sample' && done) ? <StartedSample sampleTask={state.sampleTask} /> : null}
    <OptionList name="sample" legend="Sample" hideLegend options={OPTIONS} value={chosen} onChange={(id) => { setChosen(id); setAsking(false); }} disabled={loading.pending} />
    <PythonLine state={python.state} onRetry={python.retry} />
    {asking ? <ReplaceQuestion onReplace={load} onKeep={() => setAsking(false)} /> : null}
    <div className={ds.row}>
      <button type="button" className={ds.btnMain} disabled={python.state !== 'ready' || loading.pending} aria-describedby="python-state" onClick={() => { if (draft.hasOwnWork) setAsking(true); else load(); }}>{loading.pending ? 'Loading…' : 'Try this sample'}</button>
      <button type="button" className={ds.btnPlain} disabled={finishing.pending} onClick={finish}>{state.finished ? 'Go to New task' : 'Finish without a sample'}</button>
    </div>
    {error ? <p role="alert" className={ds.dangerText}>{error}</p> : null}
  </>;
}
