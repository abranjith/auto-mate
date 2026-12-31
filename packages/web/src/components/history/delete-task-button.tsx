import { useRef, useState } from 'react';
import type { Task, TaskCounts } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { DeleteTaskDialog } from './delete-task-dialog';

/** Whole-task deletion: a quiet link that opens the dialog, and gets focus back when it closes. */
export function DeleteTaskButton({ task, counts }: { task: Task; counts: TaskCounts }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return <>
    <button ref={trigger} type="button" className={ds.linkDanger} onClick={() => setOpen(true)}>Delete task</button>
    {open ? <DeleteTaskDialog task={task} counts={counts} onClose={() => { setOpen(false); queueMicrotask(() => trigger.current?.focus()); }} /> : null}
  </>;
}
