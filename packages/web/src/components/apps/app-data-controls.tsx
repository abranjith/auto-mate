import { useState } from 'react';
import { formatBytes, type AppDetail } from '@automate/core';
import { appDataExportUrl, clearAppData, useRefreshApps } from '../../api/mini-app-queries';
import { ds } from '../../design-system/tokens';
import { ConfirmDialog } from '../shared/confirm-dialog';
import { UntrustedText } from '../shared/untrusted-text';
import { useOnce } from '../shared/use-once';

/** Download what an app saved. It never starts the app. */
export function ExportLink({ appId }: { readonly appId: number }) {
  return <a href={appDataExportUrl(appId)} download className={ds.btnPlainSmall}>Export</a>;
}

/** What the app keeps, with a way to take it out and a way to remove it. Neither needs the app to work. */
export function AppDataControls({ app }: { readonly app: AppDetail }) {
  const [clearing, setClearing] = useState<number>();
  const [notice, setNotice] = useState('');
  const refresh = useRefreshApps();
  const { pending, error, run } = useOnce();
  const clear = (revision: number) => run(async () => {
    try { await clearAppData(app.id, revision); setNotice('The data was cleared.'); setClearing(undefined); }
    finally { await refresh(); }
  });
  return <details><summary className={ds.foldSummary}>What you saved in it</summary><div className={ds.moreBody}>
    <p role="status" className={notice ? ds.successText : ds.srOnly}>{notice}</p>
    {app.data.stored ? <>
      <p>{formatBytes(app.data.byteSize)}{app.data.updatedAt ? `, last saved ${new Date(app.data.updatedAt).toLocaleString()}` : ''}. It is kept on this computer.</p>
      <div className={ds.row}><ExportLink appId={app.id} /><button type="button" className={ds.btnQuietDanger} onClick={() => { setNotice(''); setClearing(app.data.revision); }}>Clear</button></div>
    </> : <p>Nothing is saved in it.</p>}
    {clearing === undefined ? null : <ConfirmDialog title="Clear what you saved?" danger confirmLabel="Clear the data" pendingLabel="Clearing…" keepLabel="Keep the data" pending={pending} error={error} onConfirm={() => void clear(clearing)} onClose={() => setClearing(undefined)}>
      <p>Everything you saved in <UntrustedText value={app.name} /> is removed from this computer. The app stays. This can&apos;t be undone.</p>
    </ConfirmDialog>}
  </div></details>;
}
