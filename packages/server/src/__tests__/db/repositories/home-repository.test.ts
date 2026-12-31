import { afterEach, describe, expect, it } from 'vitest';
import type { ExecutionStatus } from '@automate/core';
import { HomeRepository } from '../../../db/repositories/home-repository';
import { TaskRepository } from '../../../db/repositories/task-repository';
import { TemplateRepository } from '../../../db/repositories/template-repository';
import { captureStatements, plan } from '../../support/captured-statements';
import { homeRows } from '../../support/home-rows';
import { createTempStore, type TempStore } from '../../support/ingestion-fixtures';

const stores: TempStore[] = [];
afterEach(() => stores.splice(0).forEach((store) => store.dispose()));
function fixture() {
  const store = createTempStore('automate-home-'); stores.push(store);
  return { ...homeRows(store.connection), connection: store.connection, home: new HomeRepository(store.connection), tasks: new TaskRepository(store.connection), templates: new TemplateRepository(store.connection) };
}
const time = (seconds: number) => new Date(seconds * 1000).toISOString();

describe('countRunning', () => {
  it('counts the four working statuses, not waiting or a finished run, from the partial index', () => {
    const f = fixture();
    expect(f.home.countRunning()).toBe(0);
    const statuses: ExecutionStatus[] = ['pending', 'generating', 'verifying', 'executing', 'waiting', 'awaiting_approval', 'awaiting_review', 'completed', 'failed', 'aborted', 'rejected'];
    statuses.forEach((status) => f.run(f.task(status), status));
    expect(f.home.countRunning()).toBe(4);
    const [statement] = captureStatements(f.connection, () => f.home.countRunning());
    expect(plan(f.connection, statement!)).toMatch(/USING (COVERING )?INDEX execution_active/);
  });
});

describe('listRecentResults', () => {
  it('lists the newest completion first, with the first file and how many there are', () => {
    const f = fixture();
    const [none, one, three] = [f.task('No file'), f.task('One', ['a.csv']), f.task('Three', ['x.csv', 'y.csv', 'z.csv'])];
    f.run(none, 'completed', 100); f.run(one, 'completed', 300); const newest = f.run(three, 'completed', 200);
    expect(f.home.listRecentResults(3)).toEqual({ hasMore: false, items: [
      expect.objectContaining({ taskName: 'One', firstInputName: 'a.csv', inputCount: 1 }),
      { taskId: three, taskName: 'Three', executionId: newest, completedAt: time(200), firstInputName: 'x.csv', inputCount: 3 },
      expect.objectContaining({ taskName: 'No file', firstInputName: null, inputCount: 0 }),
    ] });
  });
  it('orders by when a run was accepted, not started, and equal times by run', () => {
    const f = fixture();
    const [older, newer, tie] = [f.task('older'), f.task('newer'), f.task('tie')];
    f.run(older, 'completed', 500); f.run(newer, 'completed', 400); f.run(tie, 'completed', 400);
    expect(f.home.listRecentResults(3).items.map(({ taskName }) => taskName)).toEqual(['older', 'tie', 'newer']);
  });
  it('shows a task once, with its newest accepted run, also after a later run failed', () => {
    const f = fixture();
    const [twice, retried] = [f.task('twice'), f.task('retried')];
    f.run(twice, 'completed', 100); const second = f.run(twice, 'completed', 200);
    const good = f.run(retried, 'completed', 150); f.run(retried, 'failed', 900);
    expect(f.home.listRecentResults(3).items.map(({ executionId }) => executionId)).toEqual([second, good]);
  });
  it('leaves out every run that was not accepted, and a deleted task', () => {
    const f = fixture();
    for (const status of ['awaiting_review', 'rejected', 'failed', 'aborted', 'waiting'] as const) f.run(f.task(status), status, 100);
    const gone = f.task('gone'); f.run(gone, 'completed', 100);
    expect(f.home.listRecentResults(3).items).toHaveLength(1);
    f.tasks.deleteOwnedRows(gone);
    expect(f.home.listRecentResults(3)).toEqual({ items: [], hasMore: false });
  });
  it.each([[3, false], [4, true]])('previews three of %i, more: %s', (count, hasMore) => {
    const f = fixture();
    for (let index = 1; index <= count; index++) f.run(f.task(`t${index}`), 'completed', index);
    const listed = f.home.listRecentResults(3);
    expect([listed.items.length, listed.hasMore]).toEqual([3, hasMore]);
  });
});

describe('listSavedTasks', () => {
  it('puts an old saved task that was used today before a newer unused one, once', () => {
    const f = fixture();
    const used = f.saved('used', 100); f.saved('unused', 500);
    for (const at of [600, 900]) f.reuse(f.run(f.task('run'), 'completed', at), used, 'run', at);
    expect(f.home.listSavedTasks(3)).toEqual({ hasMore: false, items: [{ id: used, name: 'used', lastRunAt: time(900) }, { id: used + 1, name: 'unused', lastRunAt: null }] });
  });
  it('orders equal times by the newest saved, and previews three of four', () => {
    const f = fixture();
    for (const name of ['a', 'b', 'c', 'd']) f.saved(name, 7);
    const listed = f.home.listSavedTasks(3);
    expect([listed.items.map(({ name }) => name), listed.hasMore]).toEqual([['d', 'c', 'b'], true]);
  });
  it('leaves out a deleted saved task, although its runs remain, and keeps one whose runs were deleted', () => {
    const f = fixture();
    const [gone, kept] = [f.saved('gone'), f.saved('kept')];
    const run = f.task('run'); f.reuse(f.run(run, 'completed', 5), gone);
    const source = f.task('source'); f.reuse(f.run(source, 'completed', 5), kept);
    f.templates.delete(gone); f.tasks.deleteOwnedRows(source);
    expect(f.home.listSavedTasks(3).items).toEqual([{ id: kept, name: 'kept', lastRunAt: null }]);
    expect(f.home.listRecentResults(3).items.map(({ taskId }) => taskId)).toEqual([run]);
  });
});

describe('getNumbers', () => {
  it('counts nothing in an empty database', () => {
    expect(fixture().home.getNumbers()).toEqual({ tasksCompleted: 0, savedTaskReruns: 0, filesProduced: 0, handTime: null });
  });
  it('counts tasks and not runs, and only files of accepted runs, declared or not', () => {
    const f = fixture();
    const template = f.saved('Monthly', 1, 90);
    const source = f.task('source'); const first = f.run(source, 'completed', 1); f.file(source, first, 'a.csv'); f.file(source, first, 'log.csv', false);
    const rerun = f.task('rerun'); const run = f.run(rerun, 'completed', 2); f.reuse(run, template); f.file(rerun, run, 'b.csv');
    const replay = f.run(rerun, 'completed', 3); f.reuse(replay, template, 'replay'); f.file(rerun, replay, 'c.csv');
    for (const status of ['rejected', 'awaiting_review', 'failed', 'aborted'] as const) { const task = f.task(status); const id = f.run(task, status, 4); f.reuse(id, template); f.file(task, id, 'no.csv'); }
    expect(f.home.getNumbers()).toEqual({ tasksCompleted: 2, savedTaskReruns: 1, filesProduced: 4, handTime: { minutes: 90, reruns: 1 } });
  });
  it('counts a retry without a reuse row as part of the rerun it corrects', () => {
    const f = fixture();
    const task = f.task('repaired'); f.reuse(f.run(task, 'rejected', 1), f.saved('Monthly', 1, 30), 'repair');
    f.run(task, 'completed', 2);
    expect(f.home.getNumbers()).toMatchObject({ tasksCompleted: 1, savedTaskReruns: 1, handTime: { minutes: 30, reruns: 1 } });
  });
  it('adds up estimates only, and says how many reruns they cover', () => {
    const f = fixture();
    const [timed, untimed] = [f.saved('timed', 1, 90), f.saved('untimed')];
    for (const template of [timed, timed, untimed]) f.reuse(f.run(f.task('r'), 'completed', 1), template);
    expect(f.home.getNumbers()).toMatchObject({ savedTaskReruns: 3, handTime: { minutes: 180, reruns: 2 } });
  });
  it('drops the time but not the rerun with its saved task, and drops everything with the task', () => {
    const f = fixture();
    const template = f.saved('Monthly', 1, 90); const task = f.task('r'); const run = f.run(task, 'completed', 1);
    f.reuse(run, template); f.file(task, run, 'a.csv');
    f.templates.delete(template);
    expect(f.home.getNumbers()).toEqual({ tasksCompleted: 1, savedTaskReruns: 1, filesProduced: 1, handTime: null });
    f.tasks.deleteOwnedRows(task);
    expect(f.home.getNumbers()).toEqual({ tasksCompleted: 0, savedTaskReruns: 0, filesProduced: 0, handTime: null });
  });
  it('reads them in one statement', () => {
    const f = fixture();
    expect(captureStatements(f.connection, () => f.home.getNumbers())).toHaveLength(1);
  });
});

it('reports every failed read as a repository error', () => {
  const f = fixture();
  f.connection.client.exec('drop table execution_reuse; drop table execution');
  for (const read of [() => f.home.countRunning(), () => f.home.listRecentResults(3), () => f.home.listSavedTasks(3), () => f.home.getNumbers()]) expect(read).toThrow(expect.objectContaining({ code: 'REPOSITORY_ERROR', message: 'Home could not be read.' }));
});
