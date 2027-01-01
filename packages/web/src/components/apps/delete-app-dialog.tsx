import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import type { AppDetail } from '@automate/core';
import { deleteApp, refreshApps } from '../../api/mini-app-queries';
import { ds } from '../../design-system/tokens';
import { ConfirmDialog } from '../shared/confirm-dialog';
import { useOnce } from '../shared/use-once';
import { ExportLink } from './app-data-controls';

/** A quiet link that asks before it deletes an app, its versions, and its data. It works for a broken app too. */
export function DeleteApp({ app }: { readonly app: AppDetail }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const client = useQueryClient();
  const { pending, error, run } = useOnce();
  const remove = () => run(async () => {
    try { await deleteApp(app.id); }
    catch (cause) { void refreshApps(client); throw cause; }
    await navigate({ to: '/apps' });
    client.removeQueries({ queryKey: ['apps', 'detail', app.id] });
    void refreshApps(client);
  });
  return <div><button type="button" className={ds.linkDanger} onClick={() => setOpen(true)}>Delete this app</button>
    {open ? <ConfirmDialog title={`Delete ${app.name}?`} danger confirmLabel="Delete app" pendingLabel="Deleting…" keepLabel="Keep app" pending={pending} error={error} onConfirm={() => void remove()} onClose={() => setOpen(false)}>
      {app.data.stored ? <div className={ds.stackTight}><p>You saved something in this app. To keep a copy, export it first.</p><div><ExportLink appId={app.id} /></div></div> : null}
      <p>This deletes the app, all its versions, and what you saved in it. Conversations about it stay in History. This can&apos;t be undone.</p>
    </ConfirmDialog> : null}</div>;
}
