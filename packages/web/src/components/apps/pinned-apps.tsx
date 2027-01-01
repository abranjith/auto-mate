import { Link } from '@tanstack/react-router';
import { usePinnedApps } from '../../api/mini-app-queries';
import { ds } from '../../design-system/tokens';
import { UntrustedText } from '../shared/untrusted-text';

/** One line of links to the pinned apps. It never starts one, and without any it is absent (UX-045). */
export function PinnedApps() {
  const { data, isError } = usePinnedApps();
  if (isError) return <p className={ds.smallMuted}>Your pinned apps could not be loaded. They are still in <Link to="/apps" className={ds.linkButton}>Apps</Link>.</p>;
  if (!data?.items.length) return null;
  return <nav aria-label="Pinned apps" className={ds.pinnedApps}><span className={ds.fieldLabel}>Apps</span>
    {data.items.map(({ id, name }) => <Link key={id} to="/apps/$appId/open" params={{ appId: String(id) }} className={ds.linkButton}><span><UntrustedText value={name} /></span></Link>)}
  </nav>;
}
