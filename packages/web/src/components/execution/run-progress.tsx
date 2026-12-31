import { formatDurationMs, type ExecutionSummary } from '@automate/core';
import { useAbortExecution } from '../../api/task-queries';
import { ds } from '../../design-system/tokens';
import { CURRENT_STEP_ID } from '../shared/current-step';

/** The honest line: what is running, where, and with what access. */
export const RUN_ACCESS_NOTICE = 'This is running on your computer with the same access this application has.';

/** While the approved script runs: elapsed time, the honest access line, and a way to stop it. */
export function RunProgress({ execution, now }: { execution: ExecutionSummary; now: number }) {
  const abort = useAbortExecution(execution.id);
  const started = execution.startedAt ? Date.parse(execution.startedAt) : now;
  return (
    <section className={ds.panel} aria-label="Running on your file">
      <h2 id={CURRENT_STEP_ID} tabIndex={-1} className={ds.panelTitle}>Running on your file</h2>
      <p>The script is working on a copy of your file… {formatDurationMs(Math.max(0, now - started))} so far.</p>
      <p className={ds.smallMuted}>{RUN_ACCESS_NOTICE}</p>
      <div className={ds.row}>
        <button type="button" className={ds.btnPlain} disabled={abort.isPending} onClick={() => abort.mutate()}>{abort.isPending ? 'Stopping…' : 'Stop the run'}</button>
      </div>
      {abort.isError ? <p className={ds.statusDanger} role="alert">{abort.error.message}</p> : null}
    </section>
  );
}
