import { createFileRoute } from '@tanstack/react-router';
import { TaskComposer } from '../components/conversation/task-composer';
import { FirstUseNotice } from '../components/safeguards/unrestricted-run-notice';
import { ds } from '../design-system/tokens';

/** Let a person describe and start a task. */
function NewTask() {
  return (
    <section className={ds.narrowPage}>
      <h1 className={ds.pageTitle}>New task</h1>
      <TaskComposer notice={<FirstUseNotice />} />
    </section>
  );
}

export const Route = createFileRoute('/new')({ component: NewTask });
