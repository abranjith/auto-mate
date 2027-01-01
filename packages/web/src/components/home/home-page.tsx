import { AutoMateError, type HomeSummary } from '@automate/core';
import { Link } from '@tanstack/react-router';
import { useHomeSummary } from '../../api/home-queries';
import { ds } from '../../design-system/tokens';
import { PinnedApps } from '../apps/pinned-apps';
import { NeedsYouStrip } from '../history/needs-you-strip';
import { HomeNumbers } from './home-numbers';
import { RecentResults } from './recent-results';
import { SavedShortcuts } from './saved-shortcuts';

const NewTaskLink = () => <Link to="/new" className={ds.btnMain}>New task</Link>;

/** Whether there is nothing to come back to yet. */
function isFirstUse({ needsYou, runningCount, recentResults, savedTasks }: HomeSummary): boolean {
  return runningCount === 0 && [needsYou, recentResults, savedTasks].every(({ items }) => items.length === 0);
}

/** The page before the first task. */
function Welcome() {
  return <section aria-labelledby="welcome" className={ds.panel}>
    <h2 id="welcome" className={ds.panelTitle}>What can Auto-Mate do for you?</h2>
    <p>Describe what you want done with a spreadsheet, and Auto-Mate will do it with you. Your results will show up here.</p>
    <div><NewTaskLink /></div>
  </section>;
}

function RunningLine({ count }: { count: number }) {
  if (count === 0) return null;
  return <p><Link to="/history" search={{ status: 'running' }} className={ds.linkButton}>{count === 1 ? '1 task is running now.' : `${count} tasks are running now.`}</Link></p>;
}

function LoadProblem({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const reference = error instanceof AutoMateError ? error.correlationId : undefined;
  return <div role="alert" className={ds.noteDanger}>
    <p>Home could not be loaded.{reference ? ` Reference: ${reference}.` : ''}</p>
    <button type="button" className={ds.btnPlainSmall} onClick={onRetry}>Try again</button>
  </div>;
}

function Sections({ summary }: { summary: HomeSummary }) {
  const { needsYou } = summary;
  return <>
    <NeedsYouStrip items={needsYou.items} seeAll={needsYou.hasMore ? <Link to="/history" search={{ status: 'needs_you' }} aria-label="See all tasks that need you" className={ds.linkButton}>See all</Link> : null} />
    <div className={ds.stackTight}><SavedShortcuts {...summary.savedTasks} /><PinnedApps /></div>
    <RecentResults {...summary.recentResults} />
    <HomeNumbers numbers={summary.numbers} />
  </>;
}

/** What waits for the person, what they can run again, and what they finished. **New task** never waits for the summary. */
export function HomePage() {
  const { data: summary, error, refetch } = useHomeSummary();
  const firstUse = summary !== undefined && isFirstUse(summary);
  return <div className={ds.homePage}>
    <div className={ds.pageHead}>
      <div><h1 className={ds.pageTitle}>Home</h1><RunningLine count={summary?.runningCount ?? 0} /></div>
      {firstUse ? null : <NewTaskLink />}
    </div>
    {firstUse ? <><Welcome /><PinnedApps /></> : summary ? <Sections summary={summary} /> : error ? <LoadProblem error={error} onRetry={() => void refetch()} /> : <p role="status" className={ds.smallMuted}>Loading…</p>}
  </div>;
}
