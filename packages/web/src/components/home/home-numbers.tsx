import { describeManualTime, type HomeNumbers as Numbers } from '@automate/core';
import { ds } from '../../design-system/tokens';

const count = (amount: number, one: string, many: string): string => `${amount} ${amount === 1 ? one : many}`;

/** Time by hand, only ever from the person's own estimates. */
function timeSaved({ handTime, savedTaskReruns }: Numbers): string {
  if (handTime === null) return '';
  const coverage = handTime.reruns < savedTaskReruns ? ` for ${handTime.reruns} of the ${savedTaskReruns}` : '';
  return ` About ${describeManualTime(handTime.minutes)} saved, from your own estimates${coverage}.`;
}

/** What the person has done so far, in one small sentence. Nothing before the first completed task. */
export function HomeNumbers({ numbers }: { numbers: Numbers }) {
  if (numbers.tasksCompleted === 0) return null;
  const done = [count(numbers.tasksCompleted, 'task', 'tasks') + ' completed', count(numbers.savedTaskReruns, 'saved task', 'saved tasks') + ' run again', count(numbers.filesProduced, 'file', 'files') + ' made'];
  return <p className={ds.numbers}>{done.join(', ')}.{timeSaved(numbers)} Counted from the tasks still on this computer.</p>;
}
