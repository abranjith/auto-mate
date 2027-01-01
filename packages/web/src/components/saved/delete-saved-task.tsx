import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { deleteTemplate } from '../../api/template-queries';
import { ds } from '../../design-system/tokens';
import { ConfirmDialog } from '../shared/confirm-dialog';
import { useOnce } from '../shared/use-once';

/** A quiet link that asks before it deletes a saved task and its revisions. */
export function DeleteSavedTask({ id, name, revisions }: { id: number; name: string; revisions: number }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate(); const client = useQueryClient();
  const { pending, error, run } = useOnce();
  const remove = () => run(async () => {
    await deleteTemplate(id); await client.invalidateQueries({ queryKey: ['templates'] });
    client.removeQueries({ queryKey: ['template', id] });
    client.removeQueries({ queryKey: ['home'] });
    await navigate({ to: '/saved' });
  });
  return <div><button type="button" className={ds.linkDanger} onClick={() => setOpen(true)}>Delete saved task</button>
    {open ? <ConfirmDialog title={`Delete ${name}?`} danger confirmLabel="Delete saved task" pendingLabel="Deleting…" keepLabel="Keep saved task" pending={pending} error={error} onConfirm={() => void remove()} onClose={() => setOpen(false)}>
      <p>This deletes the saved task and its {revisions === 1 ? 'one revision' : `${revisions} revisions`}. Runs you made from it stay in History.</p>
    </ConfirmDialog> : null}</div>;
}
