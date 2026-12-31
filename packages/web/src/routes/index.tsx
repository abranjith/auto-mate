import { useState } from 'react';
import { Navigate, createFileRoute } from '@tanstack/react-router';
import { useSetupState } from '../api/setup-queries';
import { ds } from '../design-system/tokens';
import { FirstUseNotice } from '../components/safeguards/unrestricted-run-notice';
import { TaskComposer } from '../components/conversation/task-composer';
import { useTaskDraft } from '../components/conversation/task-draft';

/** Let a person describe and start a task. */
function NewTask() {
  return (
    <section className={ds.narrowPage}>
      <h1 className={ds.pageTitle}>New task</h1>
      <TaskComposer notice={<FirstUseNotice />} />
    </section>
  );
}

/**
 * Open setup on a new installation, and New task otherwise.
 *
 * Only this address redirects. A draft in progress stays here, which is how a
 * sample goes on from setup. When the answer cannot be read, New task opens.
 */
function Start() {
  const setup = useSetupState();
  const draft = useTaskDraft();
  // Decided once: a draft that is emptied here, by hand or because its task started, must not send the person away.
  const [writing] = useState(!draft.isEmpty);
  if (setup.isPending && !writing) return <p role="status" className={ds.smallMuted}>Loading…</p>;
  if (setup.data?.showOnOpen && !writing) return <Navigate to="/setup" replace />;
  return <NewTask />;
}
export const Route = createFileRoute('/')({ component: Start });
