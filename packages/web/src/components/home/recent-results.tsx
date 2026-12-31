import type { HomeSummary, RecentResult } from '@automate/core';
import { Link } from '@tanstack/react-router';
import { ds } from '../../design-system/tokens';
import { RelativeTime } from '../history/relative-time';

/** The first file, which tells apart the runs of one saved task. */
function InputNames({ firstInputName, inputCount }: Pick<RecentResult, 'firstInputName' | 'inputCount'>) {
  if (firstInputName === null) return null;
  return <>{firstInputName}{inputCount > 1 ? ` and ${inputCount - 1} more` : ''} · </>;
}

/** The newest accepted run of each task. Without one, nothing is shown. */
export function RecentResults({ items, hasMore }: HomeSummary['recentResults']) {
  if (items.length === 0) return null;
  return <section aria-labelledby="recent-results">
    <div className={ds.homeSectionHead}><h2 id="recent-results" className={ds.panelTitle}>Recent results</h2>{hasMore ? <Link to="/history" search={{ status: 'done' }} aria-label="See all recent results" className={ds.linkButton}>See all</Link> : null}</div>
    <ul className={ds.rowList}>{items.map((item) => <li key={item.taskId} className={ds.homeRow}><div>
      <Link to="/tasks/$taskId/runs/$executionId" params={{ taskId: String(item.taskId), executionId: String(item.executionId) }} className={ds.rowLink}>{item.taskName}</Link>
      <p className={ds.smallMuted}><InputNames {...item} /><RelativeTime at={item.completedAt} /></p>
    </div></li>)}</ul>
  </section>;
}
