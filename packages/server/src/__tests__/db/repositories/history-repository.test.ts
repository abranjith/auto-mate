import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { HISTORY_STATUS_GROUPS, type ExecutionStatus } from '@automate/core';
import { createTempStore, type TempStore } from '../../support/ingestion-fixtures';
import { captureStatements, plan } from '../../support/captured-statements';
import { homeRows } from '../../support/home-rows';
import { TaskRepository } from '../../../db/repositories/task-repository';
import { ExecutionRepository } from '../../../db/repositories/execution-repository';
import { HistoryRepository } from '../../../db/repositories/history-repository';

const stores: TempStore[] = [];
afterEach(() => stores.splice(0).forEach((store) => store.dispose()));
function fixture() {
  const store = createTempStore('automate-history-'); stores.push(store);
  return { store, tasks: new TaskRepository(store.connection), executions: new ExecutionRepository(store.connection), history: new HistoryRepository(store.connection) };
}
type Fixture = ReturnType<typeof fixture>;
const setStatus = (f: Fixture, id: number, status: ExecutionStatus) => f.store.connection.client.prepare('update execution set status = ? where id = ?').run(status, id);

describe('HistoryRepository', () => {
  it('uses five SQL queries for a page regardless of page size', () => {
    const f = fixture();
    for (let index = 0; index < 60; index++) f.tasks.createWithExecution(`Task ${index}`);
    for (const limit of [1, 20, 50]) expect(captureStatements(f.store.connection, () => f.history.listTasks({ limit })), `limit ${limit}`).toHaveLength(5);
  });

  it('pages tasks by the latest execution without duplicates, omissions, or ties', () => {
    const f = fixture();
    for (let i = 1; i <= 45; i++) {
      const created = f.tasks.createWithExecution(`Task ${i}`);
      for (let extra = 0; extra < i % 4; extra++) f.store.connection.client.prepare("insert into execution (task_id, status, trigger) values (?, 'failed', 'rerun')").run(created.task.id);
    }
    const pages: number[] = []; const all = []; let cursor: number | undefined; let hasMore = true;
    while (hasMore) {
      const page = f.history.listTasks({ limit: 20, ...(cursor ? { cursor } : {}) });
      pages.push(page.items.length); all.push(...page.items); cursor = page.nextCursor ? Number(page.nextCursor) : undefined;
      hasMore = page.hasMore;
    }
    expect(pages).toEqual([20, 20, 5]);
    expect(new Set(all.map((item) => item.task.id)).size).toBe(45);
    const latest = f.store.connection.client.prepare('select task_id taskId, max(id) id from execution group by task_id').all() as { taskId: number; id: number }[];
    for (const item of all) expect(item.latestRun.id).toBe(latest.find(({ taskId }) => taskId === item.task.id)?.id);
    expect(all.map((item) => item.latestRun.id)).toEqual([...all.map((item) => item.latestRun.id)].sort((a, b) => b - a));
  });

  it('lists a task given a new run between pages at most once, and at the top of a fresh first page', () => {
    const f = fixture();
    const created = Array.from({ length: 30 }, (_, index) => f.tasks.createWithExecution(`Task ${index}`));
    const first = f.history.listTasks({ limit: 20 });
    const moved = created[2]!; // on page 2 (oldest tasks come last)
    f.executions.markSettled(moved.execution.id, { status: 'failed' });
    const retry = f.executions.createRetry(moved.execution.id, null);
    const second = f.history.listTasks({ limit: 20, cursor: Number(first.nextCursor) });
    const ids = [...first.items, ...second.items].map((item) => item.task.id);
    expect(ids.filter((id) => id === moved.task.id).length).toBeLessThanOrEqual(1);
    expect(f.history.listTasks({ limit: 20 }).items[0]).toMatchObject({ task: { id: moved.task.id }, latestRun: { id: retry.id }, runCount: 2 });
  });

  it('filters by every status group, including waiting under needs_you', () => {
    const f = fixture();
    const byStatus = new Map<ExecutionStatus, number>();
    for (const status of Object.values(HISTORY_STATUS_GROUPS).flat()) {
      const created = f.tasks.createWithExecution(`In ${status}`);
      setStatus(f, created.execution.id, status); byStatus.set(status, created.task.id);
    }
    for (const [group, statuses] of Object.entries(HISTORY_STATUS_GROUPS)) {
      const listed = f.history.listTasks({ limit: 50, group: group as keyof typeof HISTORY_STATUS_GROUPS }).items.map((item) => item.task.id).sort();
      expect(listed, group).toEqual(statuses.map((status) => byStatus.get(status)!).sort());
    }
    expect(f.history.listTasks({ limit: 50, group: 'needs_you' }).items.map((item) => item.latestRun.status)).toContain('waiting');
    expect(f.history.listTasks({ limit: 50, group: 'all' }).items).toHaveLength(byStatus.size);
  });

  it('searches names and prompts as literal text', () => {
    const f = fixture();
    const percent = f.tasks.createWithExecution('Margin 50% by month');
    f.tasks.createWithExecution('Margin 500 by month');
    const underscore = f.tasks.createWithExecution('Rename a_c columns');
    f.tasks.createWithExecution('Rename abc columns');
    const described = f.tasks.create({ name: 'Quarterly', description: 'Total the invoices by supplier' });
    f.executions.create(described.id);
    const search = (q: string) => f.history.listTasks({ limit: 50, q }).items.map((item) => item.task.id);
    expect(search('50%')).toEqual([percent.task.id]);
    expect(search('a_c')).toEqual([underscore.task.id]);
    expect(search('5_0')).toEqual([]);
    expect(search('INVOICES')).toEqual([described.id]);
    expect(search('')).toHaveLength(5);
  });

  it('pages a task timeline newest first and excerpts guidance and feedback', () => {
    const f = fixture();
    const created = f.tasks.createWithExecution('Timeline');
    let previous = created.execution.id;
    for (let index = 0; index < 24; index++) {
      setStatus(f, previous, index % 2 ? 'rejected' : 'failed');
      previous = (index % 2 ? f.executions.createFeedbackRetry(previous, `private feedback ${index}`) : f.executions.createRetry(previous, index % 4 === 0 ? `private guidance ${index}` : null)).id;
    }
    const first = f.history.listRuns(created.task.id, { limit: 20 });
    const second = f.history.listRuns(created.task.id, { limit: 20, cursor: Number(first.nextCursor) });
    expect([first.items.length, second.items.length, second.hasMore]).toEqual([20, 5, false]);
    const ids = [...first.items, ...second.items].map((item) => item.id);
    expect(ids).toEqual([...ids].sort((a, b) => b - a));
    expect(first.items.find((item) => item.trigger === 'feedback')).toMatchObject({ hasReviewFeedback: false, hasGuidance: true });
    expect(first.items.find((item) => item.trigger === 'feedback')?.reason).toMatch(/private feedback/);
    expect(second.items.at(-1)?.reason).toBeNull();
    expect(first.items.every((item) => item.savedAs.length === 0)).toBe(true);
  });

  it('loads saved-task markers in one query for a page of runs', () => {
    const f = fixture();
    const created = f.tasks.createWithExecution('Saved runs');
    for (let index = 0; index < 9; index++) f.store.connection.client.prepare("insert into execution (task_id, status, trigger, guidance) values (?, 'failed', 'rerun', ?)").run(created.task.id, `Try ${index}`);
    const statements = captureStatements(f.store.connection, () => f.history.listRuns(created.task.id, { limit: 10 }));
    expect(statements.filter((entry) => entry.sql.includes('from template_revision tr join task_template tt'))).toHaveLength(1);
    expect(f.history.listRuns(created.task.id, { limit: 10 }).items.every((item) => Array.isArray(item.savedAs))).toBe(true);
  });

  it('attaches saved revisions to their source runs and drops deleted-template markers', () => {
    const f = fixture();
    const first = f.tasks.createWithExecution('Monthly');
    const secondId = Number(f.store.connection.client.prepare("insert into execution (task_id, status, trigger) values (?, 'completed', 'rerun')").run(first.task.id).lastInsertRowid);
    const templateId = Number(f.store.connection.client.prepare("insert into task_template (name, description) values ('Saved monthly', 'A report')").run().lastInsertRowid);
    const insert = f.store.connection.client.prepare("insert into template_revision (template_id, revision_number, source_execution_id, content_digest, entrypoint, summary, declared_inputs, declared_outputs, input_contract, contract_digest, runtime_fingerprint, runtime_detail, reads_wall_clock) values (?, ?, ?, ?, 'main.py', 'Report', '[]', '[]', '{}', ?, 'fp', '{}', 0)");
    insert.run(templateId, 1, first.execution.id, 'a'.repeat(64), 'b'.repeat(64));
    insert.run(templateId, 2, secondId, 'c'.repeat(64), 'd'.repeat(64));
    const items = f.history.listRuns(first.task.id, { limit: 10 }).items;
    expect(items.find((item) => item.id === first.execution.id)?.savedAs).toEqual([{ templateId, name: 'Saved monthly', revisionNumber: 1 }]);
    expect(items.find((item) => item.id === secondId)?.savedAs).toEqual([{ templateId, name: 'Saved monthly', revisionNumber: 2 }]);
    f.store.connection.client.prepare('delete from task_template where id = ?').run(templateId);
    expect(f.history.listRuns(first.task.id, { limit: 10 }).items.every((item) => item.savedAs.length === 0)).toBe(true);
  });

  it('returns a sparse record for a FEAT-103-era text-only run', () => {
    const f = fixture();
    const created = f.tasks.createWithExecution('Text only');
    const record = f.history.getRunRecord(created.execution.id);
    expect(record).toMatchObject({ inputs: [], inputsReadByRun: null, disclosure: null, questions: null, code: null, checks: null, approval: null, scriptRun: null, outputs: null, chain: { previous: null, next: [] }, transcript: { lastSeq: 0 } });
    expect(f.history.taskCounts(created.task.id)).toEqual({ runs: 1, inputs: 0, outputs: 0, openRunId: created.execution.id, savedAs: [], apps: [], favorites: [] });
    expect(f.history.getRunRecord(999)).toBeUndefined();
  });

  it('names every favorite of the task, oldest first, with the run people know it by', () => {
    const f = fixture(); const rows = homeRows(f.store.connection);
    const task = rows.task('Monthly'); const other = rows.task('Other');
    const first = rows.run(task, 'completed'); const elsewhere = rows.run(other, 'completed'); const second = rows.run(task, 'completed');
    for (const [owner, run, name] of [[task, first, 'a.csv'], [other, elsewhere, 'theirs.csv'], [task, second, 'b.csv'], [task, second, 'c.csv'], [task, second, 'plain.csv']] as const) rows.file(owner, run, name);
    const update = f.store.connection.client.prepare('update artifact set favorite = ?, title = ? where filename = ?');
    update.run(1, 'Totals', 'a.csv'); update.run(1, null, 'b.csv'); update.run(1, '  ', 'c.csv'); update.run(1, 'Theirs', 'theirs.csv');
    expect(f.history.taskCounts(task).favorites?.map(({ name, runNumber }) => [name, runNumber])).toEqual([['Totals', 1], ['b.csv', 2], ['c.csv', 2]]);
    expect(f.history.taskCounts(other).favorites).toEqual([{ id: 2, name: 'Theirs', runNumber: 1 }]);
  });

  it('links a guidance retry and a feedback re-run in both directions', () => {
    const f = fixture();
    const created = f.tasks.createWithExecution('Chain');
    f.executions.markSettled(created.execution.id, { status: 'failed' });
    const retry = f.executions.createRetry(created.execution.id, 'Use the net amount');
    setStatus(f, retry.id, 'rejected');
    const feedback = f.executions.createFeedbackRetry(retry.id, 'Totals are wrong');
    expect(f.history.getRunRecord(created.execution.id)?.chain).toEqual({ previous: null, next: [{ id: retry.id, runNumber: 2 }] });
    expect(f.history.getRunRecord(retry.id)).toMatchObject({ chain: { previous: { id: created.execution.id, runNumber: 1 }, next: [{ id: feedback.id, runNumber: 3 }] }, personWords: { guidance: 'Use the net amount' } });
    expect(f.history.getRunRecord(feedback.id)?.chain).toEqual({ previous: { id: retry.id, runNumber: 2 }, next: [] });
  });

  it('numbers runs within their own task, oldest first, however ids interleave across tasks', () => {
    const f = fixture();
    const first = f.tasks.createWithExecution('A');
    f.executions.markSettled(first.execution.id, { status: 'failed' });
    const other = f.tasks.createWithExecution('B'); // takes the next execution id
    f.executions.markSettled(other.execution.id, { status: 'failed' });
    const retry = f.executions.createRetry(first.execution.id, '');
    expect(retry.id - first.execution.id).toBe(2);
    const runs = f.history.listRuns(first.task.id, { limit: 20 }).items;
    expect(runs.map((run) => [run.id, run.runNumber])).toEqual([[retry.id, 2], [first.execution.id, 1]]);
    expect(f.history.listRuns(other.task.id, { limit: 20 }).items.map((run) => run.runNumber)).toEqual([1]);
    expect(f.history.getRunRecord(retry.id)?.execution.runNumber).toBe(2);
    expect(f.history.getRunRecord(other.execution.id)?.execution.runNumber).toBe(1);
  });

  it('selects none of the columns history must never read', () => {
    const source = readFileSync(path.join(import.meta.dirname, '..', '..', '..', 'db', 'repositories', 'history-repository.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
      // The one exception: the date of an earlier approval, which the application writes (FEAT-123).
      .replace("json_extract(payload, '$.approvedEarlierAt')", '');
    // The FEAT-110 spec §2 "never selected by history" column: a read model widens one field at a time.
    for (const column of ['agent_log_path', 'agent_session_id', 'payload', 'payload_snapshot', 'prompt_text', 'answer', 'rationale', 'content', 'stdout', 'stderr', 'message']) {
      expect(source, column).not.toMatch(new RegExp(`\\b${column}\\b`));
    }
  });

  it('serves each list from its index, as EXPLAIN QUERY PLAN reports', () => {
    const f = fixture();
    for (let index = 0; index < 20; index++) f.tasks.createWithExecution(`Task ${index}`);
    const [needsYou] = captureStatements(f.store.connection, () => f.history.listTasks({ limit: 20, group: 'needs_you' }));
    expect(plan(f.store.connection, needsYou!)).toMatch(/SEARCH e USING INDEX execution_parked/);
    expect(plan(f.store.connection, needsYou!)).toMatch(/SEARCH later USING COVERING INDEX execution_task_id/);
    const [timeline] = captureStatements(f.store.connection, () => f.history.listRuns(1, { limit: 20 }));
    expect(plan(f.store.connection, timeline!)).toMatch(/SEARCH e USING (COVERING )?INDEX execution_task_id/);
    const [active] = captureStatements(f.store.connection, () => f.executions.listActive());
    expect(plan(f.store.connection, active!)).toMatch(/USING INDEX execution_active/);
    const [parked] = captureStatements(f.store.connection, () => f.executions.listParked());
    expect(plan(f.store.connection, parked!)).toMatch(/USING INDEX execution_parked/);
  });
});
