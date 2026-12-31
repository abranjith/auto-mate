import type { VerificationReport } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { FindingMessages } from './finding-messages';

export interface WarningCheckProps {
  readonly count: number;
  /** The check report that holds the warnings; undefined until it arrives. */
  readonly report?: VerificationReport;
  readonly failed: boolean;
  readonly onRetry: () => void;
  readonly acknowledged: boolean;
  readonly onAcknowledge: (read: boolean) => void;
}

/** This run's warnings, and the person's word that they read them. The box stays off until there is something to read. */
export function WarningCheck({ count, report, failed, onRetry, acknowledged, onAcknowledge }: WarningCheckProps) {
  const noun = count === 1 ? 'warning' : 'warnings';
  return <div className={ds.noteWarning}>
    <details>
      <summary className={ds.foldSummary}><span className={ds.warningText}>Read the {count} {noun}</span></summary>
      {report ? <FindingMessages findings={report.findings.filter(({ isBlocking }) => !isBlocking)} /> : failed ? null : <p className={ds.smallMuted}>Loading…</p>}
    </details>
    {failed && !report ? <p role="alert">The {noun} could not be loaded. <button type="button" className={ds.linkButton} onClick={onRetry}>Try again</button></p> : null}
    <label className={ds.optionRow}><input type="checkbox" className={ds.optionInput} disabled={!report} checked={acknowledged} onChange={(event) => onAcknowledge(event.target.checked)} /><span>I have read the {noun}</span></label>
  </div>;
}
