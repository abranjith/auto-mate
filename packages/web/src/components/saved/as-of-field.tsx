import { formatCalendarDate } from '@automate/core';
import { ds } from '../../design-system/tokens';

/** The date a run treats as today, in a fold because most runs do not change it. */
export function AsOfField({ date, onChange, zone }: { date: string | null; onChange: (date: string | null) => void; zone: string }) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const part = (kind: string) => parts.find((item) => item.type === kind)?.value ?? '';
  const today = `${part('year')}-${part('month')}-${part('day')}`;
  return <details><summary className={ds.foldSummary}>{date ? `As of ${formatCalendarDate(date)}` : `As of today, ${formatCalendarDate(today)}`}</summary><div className={ds.moreBody}>
    <div className={ds.fieldGroup}><label htmlFor="as-of-date" className={ds.fieldLabel}>Date</label>
      <input id="as-of-date" type="date" className={ds.fieldInput} max={today} value={date ?? ''} aria-describedby="as-of-hint" onChange={(event) => onChange(event.target.value || null)} />
      <p id="as-of-hint" className={ds.smallMuted}>The task treats this date as today ({zone}). Clear it to use today.</p></div>
    {date ? <div><button type="button" className={ds.linkButton} onClick={() => onChange(null)}>Use today</button></div> : null}
  </div></details>;
}
