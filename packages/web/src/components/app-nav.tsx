import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from '@tanstack/react-router';
import { ds } from '../design-system/tokens';

const HOME_ONLY = { exact: true };

/** The places to go, in the top bar from 768 px (UX-003). The router marks the current one with `aria-current`. @returns The navigation. */
export function TopNav() {
  return <nav aria-label="Main navigation" className={ds.nav}>
    <Link to="/" activeOptions={HOME_ONLY} className={ds.navLink}>Home</Link>
    <Link to="/results" className={ds.navLink}>Results</Link>
    <Link to="/saved" className={ds.navLink}>Saved tasks</Link>
    <Link to="/apps" className={ds.navLink}>Apps</Link>
    <Link to="/history" className={ds.navLink}>History</Link>
    <Link to="/new" className={ds.navNew}>New task</Link>
    <Link to="/settings" className={ds.navLink}>Settings</Link>
  </nav>;
}

/** One outlined picture above a label in the bottom bar. */
function TabIcon({ path }: { readonly path: string }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true" className={ds.tabIcon}><path d={path} /></svg>;
}

/** The places that do not fit the bottom bar. The page behind it cannot be reached while it is open. */
function MoreSheet({ onClose }: { readonly onClose: () => void }) {
  const first = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    const root = document.getElementById('root');
    if (root) root.inert = true;
    first.current?.focus();
    return () => { if (root) root.inert = false; };
  }, []);
  return createPortal(<div className={ds.sheetBackdrop} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }} onKeyDown={(event) => { if (event.key === 'Escape') onClose(); }}>
    <div role="dialog" aria-modal="true" aria-labelledby="more-title" className={ds.sheet}>
      <h2 id="more-title" className={ds.panelTitle}>More</h2>
      <ul className={ds.rowList}>
        <li><Link ref={first} to="/apps" className={ds.sheetLink} onClick={onClose}>Apps</Link></li>
        <li><Link to="/history" className={ds.sheetLink} onClick={onClose}>History</Link></li>
        <li><Link to="/settings" className={ds.sheetLink} onClick={onClose}>Settings</Link></li>
      </ul>
      <button type="button" className={ds.btnPlain} onClick={onClose}>Close</button>
    </div>
  </div>, document.body);
}

/** The places to go, in a bar at the bottom below 768 px (UX-003). @returns The navigation and, when it is open, the **More** sheet. */
export function BottomNav() {
  const [open, setOpen] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const inMore = useLocation({ select: ({ pathname }) => pathname.startsWith('/apps') || pathname.startsWith('/history') || pathname.startsWith('/settings') });
  const close = (): void => { setOpen(false); queueMicrotask(() => more.current?.focus()); };
  return <nav aria-label="Main navigation" className={ds.tabBar}>
    <Link to="/" activeOptions={HOME_ONLY} className={ds.tabLink}><TabIcon path="M4 11l8-7 8 7v9h-5v-6H9v6H4z" />Home</Link>
    <Link to="/results" className={ds.tabLink}><TabIcon path="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6" />Results</Link>
    <Link to="/new" className={ds.tabLink}><TabIcon path="M12 5v14M5 12h14" />New task</Link>
    <Link to="/saved" className={ds.tabLink}><TabIcon path="M4 12a8 8 0 1 0 3-6.2M4 4v4h4" />Saved</Link>
    <button ref={more} type="button" className={ds.tabLink} aria-haspopup="dialog" aria-expanded={open} aria-current={inMore ? 'true' : undefined} onClick={() => setOpen(true)}><TabIcon path="M5 7h14M5 12h14M5 17h14" />More</button>
    {open ? <MoreSheet onClose={close} /> : null}
  </nav>;
}
