import { useEffect, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import type { AppDetail } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { UntrustedText } from '../shared/untrusted-text';
import { AppDataControls } from './app-data-controls';
import { AppVersions } from './app-versions';
import { ChangeAppForm } from './change-app-form';
import { DeleteApp } from './delete-app-dialog';
import { PinButton } from './pin-button';

/** A change that is being made, or that waits for the person. */
function OpenChange({ change }: { readonly change: NonNullable<AppDetail['openChange']> }) {
  const waits = ['waiting', 'awaiting_approval', 'awaiting_review'].includes(change.status);
  return <p>{waits ? 'A change to this app waits for you.' : 'A change to this app is being made.'} <Link to="/tasks/$taskId/runs/$executionId" params={{ taskId: String(change.taskId), executionId: String(change.executionId) }} className={ds.linkButton}>Go to the change</Link></p>;
}

/** What is done often is in view. Versions and data are folded, and deleting comes last (UX-062). It never starts the app. */
export function AppPage({ app }: { readonly app: AppDetail }) {
  const [changing, setChanging] = useState(false);
  const ask = useRef<HTMLButtonElement>(null);
  const wasChanging = useRef(false);
  useEffect(() => { if (wasChanging.current && !changing) ask.current?.focus(); wasChanging.current = changing; }, [changing]);
  return <div className={ds.savedPage}>
    <p><Link to="/apps" className={ds.linkButton}>‹ Apps</Link></p>
    <div className={ds.section}>
      <header className={ds.stackTight}><h1 className={ds.pageTitle}><UntrustedText value={app.name} /></h1><p><UntrustedText value={app.version.summary} /></p><p className={ds.smallMuted}>Version {app.version.number}</p></header>
      {app.openChange ? <OpenChange change={app.openChange} /> : null}
      <div className={ds.row}><Link to="/apps/$appId/open" params={{ appId: String(app.id) }} className={changing ? ds.btnPlain : ds.btnMain}>Open app</Link>
        {changing || app.openChange ? null : <button ref={ask} type="button" className={ds.btnPlain} onClick={() => setChanging(true)}>Ask for a change</button>}
        <PinButton id={app.id} name={app.name} pinned={app.pinned} /></div>
      {changing && !app.openChange ? <ChangeAppForm appId={app.id} onClose={() => setChanging(false)} /> : null}
    </div>
    <div className={ds.stackTight}><AppVersions appId={app.id} current={app.version.number} /><AppDataControls app={app} /></div>
    <DeleteApp app={app} />
  </div>;
}
