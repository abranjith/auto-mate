import type { ManualTimeUnit } from '@automate/core';
import { ds } from '../../design-system/tokens';

/** What the person typed about the time by hand. */
export interface ManualTimeAnswer { readonly text: string; readonly unit: ManualTimeUnit }

/** The optional question about time by hand. A text field, because a number field reports an unreadable entry as blank, which looks like a skip. */
export function ManualTimeField({ value, problem, onChange }: { value: ManualTimeAnswer; problem?: string | undefined; onChange: (value: ManualTimeAnswer) => void }) {
  return <div className={ds.fieldGroup}>
    <label htmlFor="manual-time" className={ds.fieldLabel}>How long would this take by hand? (optional)</label>
    <div className={ds.amountRow}>
      <input id="manual-time" inputMode="decimal" autoComplete="off" className={ds.amountInput} value={value.text} aria-invalid={problem !== undefined} aria-describedby={problem ? 'manual-time-problem manual-time-hint' : 'manual-time-hint'} onChange={(event) => onChange({ ...value, text: event.target.value })} />
      <select aria-label="Minutes or hours" className={ds.amountUnit} value={value.unit} onChange={(event) => onChange({ ...value, unit: event.target.value as ManualTimeUnit })}><option value="minutes">minutes</option><option value="hours">hours</option></select>
    </div>
    {problem ? <p id="manual-time-problem" role="alert" className={ds.dangerText}>{problem}</p> : null}
    <p id="manual-time-hint" className={ds.smallMuted}>Leave it blank to skip. Home uses it to show how much work you didn&apos;t do by hand.</p>
  </div>;
}
