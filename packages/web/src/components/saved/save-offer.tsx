import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getSavePreview } from '../../api/template-queries';
import { ds } from '../../design-system/tokens';
import { CURRENT_STEP_ID } from '../shared/current-step';
import { SaveTaskDialog } from './save-task-dialog';

/**
 * What comes after an accepted result: saving the task, offered when its value
 * is clear. A run that is already saved, or cannot be, gets one line instead.
 * `expected` keeps the panel in place while the answer loads, so that focus has
 * somewhere to go.
 */
export function SaveOffer({ executionId, expected, runAgain }: { executionId: number; expected: boolean; runAgain: ReactNode }) {
  const preview = useQuery({ queryKey: ['save-preview', executionId], queryFn: () => getSavePreview(executionId) });
  const again = runAgain ? <details><summary className={ds.foldSummary}>Run it again</summary><div className={ds.foldBody}>{runAgain}</div></details> : null;
  const offered = preview.data ? preview.data.saveable && !preview.data.alreadySaved : expected && !preview.isError;
  if (!offered) return <div className={ds.stackTight}>{preview.data ? <SaveTaskDialog executionId={executionId} /> : null}{again}</div>;
  return <section className={ds.panel} aria-label="Do this again next month?">
    <h2 id={CURRENT_STEP_ID} tabIndex={-1} className={ds.panelTitle}>Do this again next month?</h2>
    <p>Save the task and run it on a new file, without paying for the AI to write it again.</p>
    <div className={ds.stackTight}><SaveTaskDialog executionId={executionId} />{again}</div>
  </section>;
}
