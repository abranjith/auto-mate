import { Link } from '@tanstack/react-router';
import type { AppListItem } from '@automate/core';
import { useApps } from '../../api/mini-app-queries';
import { ds } from '../../design-system/tokens';
import { UntrustedText } from '../shared/untrusted-text';
import { LoadProblem } from './load-problem';
import { PinButton } from './pin-button';

function AppRow({ app, index }: { readonly app: AppListItem; readonly index: number }) {
  const params = { appId: String(app.id) };
  return <li className={ds.homeRow} data-app-index={index}>
    <div><Link to="/apps/$appId" params={params} className={ds.rowLink}><span><UntrustedText value={app.name} /></span></Link>
      <p className={ds.small}><UntrustedText value={app.summary} /></p><p className={ds.smallMuted}>Version {app.versionNumber}</p></div>
    <div className={ds.row}><PinButton id={app.id} name={app.name} pinned={app.pinned} /><Link to="/apps/$appId/open" params={params} aria-label={`Open ${app.name}`} className={ds.btnPlainSmall}>Open</Link></div>
  </li>;
}

/** Every app the person kept, newest first. Nothing here starts one (UX-061). */
export function AppList() {
  const list = useApps();
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const more = async () => {
    const next = items.length;
    await list.fetchNextPage();
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-app-index="${next}"] a`)?.focus());
  };
  return <div className={ds.homePage}>
    <h1 className={ds.pageTitle}>Apps</h1>
    {list.isPending ? <p role="status" className={ds.smallMuted}>Loading apps…</p> : null}
    {list.data && items.length === 0 ? <p>No apps yet. Ask for one in a new task without a file, for example “Make me a tip calculator”. <Link to="/new" className={ds.linkButton}>New task</Link></p> : null}
    {items.length ? <ul className={ds.rowList}>{items.map((app, index) => <AppRow key={app.id} app={app} index={index} />)}</ul> : null}
    {list.error ? <LoadProblem what="Your apps" error={list.error} onRetry={() => void (list.isFetchNextPageError ? more() : list.refetch())} /> : null}
    {list.hasNextPage && !list.isFetchNextPageError ? <div><button type="button" className={ds.btnPlain} disabled={list.isFetchingNextPage} onClick={() => void more()}>Load more</button></div> : null}
  </div>;
}
