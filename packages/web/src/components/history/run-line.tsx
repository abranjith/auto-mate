import { describeRunState, isTerminal, type ExecutionStatus } from '@automate/core';
import { ds } from '../../design-system/tokens';

const STEPS = ['Asked', 'Written', 'Your go-ahead', 'Result'] as const;

/** Where a run on a file is, as a position in the trail. */
function stepOf(status: ExecutionStatus): number {
  if (status === 'pending') return 0;
  if (status === 'generating' || status === 'waiting' || status === 'verifying') return 1;
  return status === 'awaiting_approval' ? 2 : 3;
}

/** The four steps of a run on a file. A narrow screen shows only the current one, with its number. */
function Trail({ status }: { status: ExecutionStatus }) {
  const current = stepOf(status);
  return <ol className={ds.trail} aria-label="Progress">{STEPS.map((step, index) => <li key={step} className={index === current ? ds.trailCurrent : ds.trailStep} {...(index === current ? { 'aria-current': 'step' as const } : {})}>
    {index > 0 ? <span aria-hidden="true" className={ds.trailArrow}>›</span> : null}
    {index === current ? <span className={ds.trailNumber}>Step {index + 1} of {STEPS.length}: </span> : null}{step}
  </li>)}</ol>;
}

/**
 * The one line under a task's name: where the run is, or, once it is settled or
 * was only a question, which run it is and how it ended.
 *
 * @param props.inputCount Files the run was given; null while that is not known yet.
 */
export function RunLine({ status, errorCode, runNumber, inputCount }: { status: ExecutionStatus; errorCode?: string | null; runNumber?: number; inputCount: number | null }) {
  const { label } = describeRunState({ status, errorCode, inputCount });
  if (inputCount && !isTerminal(status)) return <><Trail status={status} /><p role="status" className={ds.srOnly}>{label}</p></>;
  return <p role="status" className={ds.smallMuted}>{runNumber === undefined ? label : `Run ${runNumber} · ${label}`}</p>;
}
