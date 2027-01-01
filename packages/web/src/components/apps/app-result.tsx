import { Link } from '@tanstack/react-router';
import type { RunRecord } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { CURRENT_STEP_ID } from '../shared/current-step';
import { UntrustedText } from '../shared/untrusted-text';

/** What an accepted app run leads with: the app, and the way to open it. */
export function AppResult({ app }: { readonly app: RunRecord['app'] }) {
  return <section className={ds.panel} aria-label="Your app">
    <h2 id={CURRENT_STEP_ID} tabIndex={-1} className={ds.panelTitle}>{app ? <UntrustedText value={app.name} /> : 'Your app'}</h2>
    {!app ? <p role="status" className={ds.smallMuted}>Loading…</p> : app.id === null ? <p>You kept this app and deleted it later.</p> : <>
      <p>You kept this as version {app.versionNumber}. It is in Apps, and it stays there if you delete this task.</p>
      <div className={ds.row}><Link to="/apps/$appId/open" params={{ appId: String(app.id) }} className={ds.btnMain}>Open app</Link>
        <Link to="/apps/$appId" params={{ appId: String(app.id) }} className={ds.linkButton}>Changes, versions, and data</Link></div>
    </>}
  </section>;
}
