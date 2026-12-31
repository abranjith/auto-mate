import type { HomeSummary } from '@automate/core';
import { Link } from '@tanstack/react-router';
import { ds } from '../../design-system/tokens';
import { RelativeTime } from '../history/relative-time';

/** Saved tasks to run on another file, last used first. Without one, nothing is shown. */
export function SavedShortcuts({ items, hasMore }: HomeSummary['savedTasks']) {
  if (items.length === 0) return null;
  return <section aria-labelledby="run-again">
    <div className={ds.homeSectionHead}><h2 id="run-again" className={ds.panelTitle}>Run again</h2>{hasMore ? <Link to="/saved" aria-label="See all saved tasks" className={ds.linkButton}>See all</Link> : null}</div>
    <ul className={ds.rowList}>{items.map(({ id, name, lastRunAt }) => <li key={id} className={ds.homeRow}>
      <div><Link to="/saved/$templateId" params={{ templateId: String(id) }} className={ds.rowLink}>{name}</Link>
        <p className={ds.smallMuted}>{lastRunAt === null ? 'Never run' : <>Last run <RelativeTime at={lastRunAt} /></>}</p></div>
      <Link to="/saved/$templateId/run" params={{ templateId: String(id) }} aria-label={`Run with another file: ${name}`} className={ds.btnPlainSmall}>Run with another file</Link>
    </li>)}</ul>
  </section>;
}
