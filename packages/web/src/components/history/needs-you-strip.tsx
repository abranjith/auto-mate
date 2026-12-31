import type { ReactNode } from 'react';
import { describeNeedsYou, type TaskHistoryItem } from '@automate/core';
import { Link } from '@tanstack/react-router';
import { ds } from '../../design-system/tokens';

/** Runs that wait for the person, on Home and above History's list. Nothing waiting shows nothing. `seeAll` is a link to the rest. */
export function NeedsYouStrip({ items, seeAll }: { items: readonly TaskHistoryItem[]; seeAll?: ReactNode }) {
  if (items.length === 0) return null;
  return <section aria-labelledby="needs-you">
    <div className={ds.homeSectionHead}><h2 id="needs-you" className={ds.panelTitle}>Needs you</h2>{seeAll}</div>
    <ul className={ds.rowList}>{items.map(({ task, latestRun: run }) => {
      const action = describeNeedsYou(run.status as 'waiting' | 'awaiting_approval' | 'awaiting_review');
      return <li key={task.id} className={ds.homeRow}>
        <div><strong className={ds.rowTitle}>{task.name}</strong><p className={ds.smallMuted}>Waiting since {new Date(run.statusSince ?? run.createdAt).toLocaleString()}</p></div>
        <Link to="/tasks/$taskId/runs/$executionId" params={{ taskId: String(task.id), executionId: String(run.id) }} aria-label={`${action}: ${task.name}`} className={ds.btnPlainSmall}>{action}</Link>
      </li>;
    })}</ul>
  </section>;
}
