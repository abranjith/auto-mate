import { INTERRUPTED_ON_RESTART, RepositoryError, type HomeNumbers, type HomeSummary, type RecentResult, type SavedShortcut } from '@automate/core';
import type { DatabaseConnection } from '../client';
import { statusLiterals } from '../status-sql';

type SqlRow = Record<string, unknown>;
const iso = (epoch: unknown): string => new Date(Number(epoch) * 1000).toISOString();

/** Keep `limit` of the `limit + 1` rows that were read, and say whether there are more. */
function section<T>(rows: SqlRow[], limit: number, present: (row: SqlRow) => T): { items: T[]; hasMore: boolean } {
  return { items: rows.slice(0, limit).map(present), hasMore: rows.length > limit };
}

/**
 * A task is a rerun when any of its runs used a saved task: a retry of a rejected
 * repair has no reuse row of its own. All reuse rows of one task name the same
 * saved task, so `max` picks that one.
 */
const NUMBERS_SQL = `
  with done as (select distinct task_id from execution where status = 'completed'),
  rerun as (
    select done.task_id, max(r.template_id) template_id
    from done join execution e on e.task_id = done.task_id join execution_reuse r on r.execution_id = e.id
    group by done.task_id
  ),
  timed as (select t.manual_minutes minutes from rerun join task_template t on t.id = rerun.template_id where t.manual_minutes is not null)
  select (select count(*) from done) tasksCompleted,
    (select count(*) from rerun) savedTaskReruns,
    (select count(*) from artifact a join execution e on e.id = a.execution_id where e.status = 'completed') filesProduced,
    (select count(*) from timed) handReruns,
    (select coalesce(sum(minutes), 0) from timed) handMinutes`;

/** What the home page counts and lists. It only reads, and reads no prompt, code, or cell value. */
export class HomeRepository {
  constructor(private readonly connection: DatabaseConnection) {}

  /** Count runs that are working now. A run that waits for the person is not one of them. */
  countRunning(): number {
    // Literal, and with `waiting` taken out again: only then does SQLite use the partial `execution_active` index.
    return this.read(() => Number(this.all(`select count(*) n from execution where status in (${statusLiterals(INTERRUPTED_ON_RESTART)}) and status <> 'waiting'`)[0]?.n ?? 0));
  }

  /** List each task's newest accepted run, by when it was accepted. */
  listRecentResults(limit: number): HomeSummary['recentResults'] {
    return this.read(() => section(this.all(`
      select t.id taskId, t.name taskName, e.id executionId, e.completed_at completedAt,
        (select u.original_filename from upload u where u.task_id = t.id order by u.id limit 1) firstInputName,
        (select count(*) from upload u where u.task_id = t.id) inputCount
      from execution e join task t on t.id = e.task_id
      where e.status = 'completed' and not exists (select 1 from execution later where later.task_id = e.task_id and later.id > e.id and later.status = 'completed')
      order by e.completed_at desc, e.id desc limit ?`, limit + 1), limit, (row): RecentResult => ({
      taskId: Number(row.taskId), taskName: String(row.taskName), executionId: Number(row.executionId), completedAt: iso(row.completedAt),
      firstInputName: row.firstInputName === null ? null : String(row.firstInputName), inputCount: Number(row.inputCount),
    })));
  }

  /** List saved tasks by last use, or by when they were saved if never used. */
  listSavedTasks(limit: number): HomeSummary['savedTasks'] {
    return this.read(() => section(this.all(`
      select t.id, t.name, max(r.created_at) lastRunAt
      from task_template t left join execution_reuse r on r.template_id = t.id
      group by t.id order by coalesce(max(r.created_at), t.created_at) desc, t.id desc limit ?`, limit + 1), limit, (row): SavedShortcut => ({
      id: Number(row.id), name: String(row.name), lastRunAt: row.lastRunAt === null ? null : iso(row.lastRunAt),
    })));
  }

  /** Count from the rows that still exist, once per task and not once per run. */
  getNumbers(): HomeNumbers {
    return this.read(() => {
      const row = this.all(NUMBERS_SQL)[0]!;
      const reruns = Number(row.handReruns);
      return {
        tasksCompleted: Number(row.tasksCompleted), savedTaskReruns: Number(row.savedTaskReruns), filesProduced: Number(row.filesProduced),
        handTime: reruns === 0 ? null : { minutes: Number(row.handMinutes), reruns },
      };
    });
  }

  private all(sql: string, ...args: number[]): SqlRow[] { return this.connection.client.prepare(sql).all(...args) as SqlRow[]; }
  private read<T>(action: () => T): T { try { return action(); } catch (cause) { throw new RepositoryError('Home could not be read.', cause); } }
}
