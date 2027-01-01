import { useLayoutEffect } from 'react';
import { createRootRoute, Link, Outlet, useLocation } from '@tanstack/react-router';
import { BottomNav, TopNav } from '../components/app-nav';
import { TaskDraftProvider } from '../components/conversation/task-draft';
import { ServerStatus } from '../components/server-status';
import { useMediaQuery } from '../components/shared/use-media-query';
import { applyTheme, savedTheme } from '../design-system/theme';
import { ds } from '../design-system/tokens';

/** Render the shared shell. Setup is one path, so it hides the places to go. @returns The bar, one navigation, and the active page. */
function RootLayout() {
  const inSetup = useLocation({ select: ({ pathname }) => pathname === '/setup' });
  const viewing = useLocation({ select: ({ pathname }) => pathname.startsWith('/view/') });
  // An open app fills the window, and its own bar has the way out (UX-005, UX-064).
  const appOpen = useLocation({ select: ({ pathname }) => /^\/apps\/[^/]+\/open\/?$/.test(pathname) });
  const wide = useMediaQuery('(min-width: 768px)', true);
  useLayoutEffect(() => applyTheme(savedTheme()), []);
  const places = !inSetup && !appOpen;
  return <div className={ds.page}>
    {appOpen ? null : <header className={ds.surface}><div className={ds.header}>
      {inSetup ? <span className={ds.brand}>Auto-Mate</span> : <Link to="/" activeOptions={{ exact: true }} className={ds.brand}>Auto-Mate</Link>}
      {places && wide ? <TopNav /> : null}
    </div></header>}
    <ServerStatus />
    <main className={appOpen ? ds.layoutApp : inSetup || wide ? (viewing ? ds.layoutWide : ds.layout) : ds.layoutAboveTabs}><TaskDraftProvider><Outlet /></TaskDraftProvider></main>
    {places && !wide ? <BottomNav /> : null}
  </div>;
}

/** Explain an unknown route. @returns A safe not-found panel. */
function NotFound() { return <div className={ds.card}><h1 className={ds.sectionTitle}>Page not found</h1><p>Choose a page from the navigation.</p></div>; }

/** Explain a route failure. @returns A safe message without stack details. */
function RouteError() { return <div className={ds.card}><h1 className={ds.sectionTitle}>This page could not be opened</h1><p>Try reloading the page.</p></div>; }

export const Route = createRootRoute({ component: RootLayout, notFoundComponent: NotFound, errorComponent: RouteError });
