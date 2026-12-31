// FEAT-119 TASK-008: save with an estimate, run it on a second file, and read Home, over real services.
import { afterEach, expect, it } from 'vitest';
import type { Server } from 'node:http';
import { Value } from '@sinclair/typebox/value';
import { HomeSummarySchema, type HomeSummary } from '@automate/core';
import { createApp } from '../app';
import { getServerConfig } from '../config/env';
import { HomeRepository } from '../db/repositories/home-repository';
import { TaskDeletionService } from '../history/task-deletion-service';
import { acceptedHarness, reuseServices, runSavedToCompletion, stageSimilar } from './support/reuse-harness';

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

it('shows a rerun of a saved task, its files, and the time from the estimate, and forgets it once deleted', async () => {
  const h = await acceptedHarness(); cleanups.push(() => h.dispose());
  const s = reuseServices(h);
  const home = { history: s.history, home: new HomeRepository(h.store.connection) };
  const server: Server = createApp({ logger: h.logger, dataRoot: h.store.root, version: 'test', getSchemaVersion: () => '1', paths: h.store.paths, serverConfig: getServerConfig({}), home }).listen(0, '127.0.0.1');
  cleanups.push(() => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); });
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('No port');
  const read = async () => (await fetch(`http://127.0.0.1:${address.port}/api/home`)).json() as Promise<HomeSummary>;

  const { template } = s.save.save(h.execution.id, { name: 'Monthly', manualMinutes: 90 });
  const sessions = h.provider.sessions.length;
  const upload = await stageSimilar(h, 'october.csv');
  const rerun = await runSavedToCompletion(h, s, template.id, upload.id);
  const summary = await read();
  expect(Value.Check(HomeSummarySchema, summary)).toBe(true);
  expect(summary).toMatchObject({
    needsYou: { items: [], hasMore: false }, runningCount: 0,
    recentResults: { hasMore: false, items: [{ taskId: rerun.task.id, taskName: 'Monthly', executionId: rerun.execution.id, firstInputName: 'october.csv', inputCount: 1 }, { taskId: h.task.id, executionId: h.execution.id }] },
    savedTasks: { hasMore: false, items: [{ id: template.id, name: 'Monthly', lastRunAt: expect.any(String) }] },
    numbers: { tasksCompleted: 2, savedTaskReruns: 1, filesProduced: 2, handTime: { minutes: 90, reruns: 1 } },
  });
  expect(h.provider.sessions).toHaveLength(sessions);

  await h.quiesce();
  await new TaskDeletionService({ paths: h.store.paths, tasks: h.repos.tasks, executions: h.repos.executions, registry: h.registry, logger: h.logger }).delete(rerun.task.id);
  const after = await read();
  expect(after.recentResults.items.map(({ taskId }) => taskId)).toEqual([h.task.id]);
  expect(after.numbers).toEqual({ tasksCompleted: 1, savedTaskReruns: 0, filesProduced: 1, handTime: null });
});
