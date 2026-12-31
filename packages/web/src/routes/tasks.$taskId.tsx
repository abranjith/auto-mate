import { createFileRoute, Outlet } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { getTask } from '../api/task-queries';
import { ds } from '../design-system/tokens';

/** The task's name, above whichever of its runs is open. */
function TaskPage() {
  const { taskId } = Route.useParams();
  const id = Number(taskId);
  const task = useQuery({ queryKey: ['task', taskId], queryFn: () => getTask(id) });
  if (task.isPending) return <p className={ds.statusMuted}>Loading task…</p>;
  if (task.isError || !task.data) return <p className={ds.statusDanger}>This task was deleted or never existed. <a href="/history" className={ds.historyLink}>Back to History</a></p>;
  return <div className={ds.taskPage}>
    <h1 className={ds.pageTitle}>{task.data.task.name}</h1>
    <Outlet />
  </div>;
}

export const Route = createFileRoute('/tasks/$taskId')({ component: TaskPage });
