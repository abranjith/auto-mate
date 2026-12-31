import type { ReactNode } from 'react';
import type { ExecutionSummary } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { CURRENT_STEP_ID } from '../shared/current-step';
import { RunControls } from './run-controls';

/** The current panel while Auto-Mate works and the person has nothing to decide. */
export function WorkingPanel({ title, execution, children }: { title: string; execution: ExecutionSummary; children?: ReactNode }) {
  return <section className={ds.panel} aria-label={title}>
    <h2 id={CURRENT_STEP_ID} tabIndex={-1} className={ds.panelTitle}>{title}</h2>
    {children}
    <p className={ds.textMuted}>You can leave this page. History shows when Auto-Mate needs you.</p>
    <RunControls execution={execution} />
  </section>;
}
