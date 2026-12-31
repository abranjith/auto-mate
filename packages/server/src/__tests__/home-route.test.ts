import { afterEach, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import { Value } from '@sinclair/typebox/value';
import { HomeSummarySchema, type ApiError, type HomeSummary } from '@automate/core';
import { createApp } from '../app';
import { getServerConfig } from '../config/env';
import { HistoryRepository } from '../db/repositories/history-repository';
import { HomeRepository } from '../db/repositories/home-repository';
import { capturingLogger } from './support/history-app';
import { homeRows } from './support/home-rows';
import { createTempStore, type TempStore } from './support/ingestion-fixtures';

const stores: TempStore[] = []; const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); }
  stores.splice(0).forEach((store) => store.dispose());
});
async function fixture() {
  const store = createTempStore('automate-home-route-'); stores.push(store);
  const { logger, lines } = capturingLogger();
  const app = createApp({ logger, dataRoot: store.root, version: 'test', getSchemaVersion: () => '1', paths: store.paths, serverConfig: getServerConfig({}), home: { history: new HistoryRepository(store.connection), home: new HomeRepository(store.connection) } });
  const server = app.listen(0, '127.0.0.1'); servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('No port');
  const get = (query = '') => fetch(`http://127.0.0.1:${address.port}/api/home${query}`);
  return { ...homeRows(store.connection), store, lines, get, read: async () => (await get()).json() as Promise<HomeSummary> };
}

describe('GET /api/home', () => {
  it('returns empty lists and zeros for a new installation', async () => {
    const f = await fixture();
    expect(await f.read()).toEqual({ needsYou: { items: [], hasMore: false }, runningCount: 0, recentResults: { items: [], hasMore: false }, savedTasks: { items: [], hasMore: false }, numbers: { tasksCompleted: 0, savedTaskReruns: 0, filesProduced: 0, handTime: null } });
  });

  it('returns each parked status, newest first, and counts the runs that work', async () => {
    const f = await fixture();
    for (const status of ['waiting', 'awaiting_approval', 'awaiting_review', 'pending', 'generating', 'verifying', 'executing'] as const) f.run(f.task(status), status);
    const response = await f.get();
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    const summary = await response.json() as HomeSummary;
    expect(Value.Check(HomeSummarySchema, summary)).toBe(true);
    expect(summary.needsYou.items.map(({ latestRun }) => latestRun.status)).toEqual(['awaiting_review', 'awaiting_approval', 'waiting']);
    expect([summary.needsYou.hasMore, summary.runningCount]).toEqual([false, 4]);
  });

  it('previews three of four waiting tasks', async () => {
    const f = await fixture();
    for (let index = 0; index < 4; index++) f.run(f.task(`t${index}`), 'waiting');
    const { needsYou } = await f.read();
    expect([needsYou.items.length, needsYou.hasMore]).toEqual([3, true]);
  });

  it('refuses a query parameter', async () => {
    const response = await (await fixture()).get('?x=1');
    expect(response.status).toBe(400);
    expect((await response.json() as ApiError).error.code).toBe('VALIDATION_ERROR');
  });

  it('hides the reason of a failed read, and gives a reference', async () => {
    const f = await fixture();
    f.store.connection.client.exec('drop table execution_reuse');
    const response = await f.get(); const text = await response.text();
    expect(response.status).toBe(500);
    expect((JSON.parse(text) as ApiError).error).toMatchObject({ code: 'REPOSITORY_ERROR', correlationId: expect.stringMatching(/\S/) });
    expect(text).not.toMatch(/select|execution_reuse|automate-home-route/);
  });

  it('logs counts, and never a name or an estimate', async () => {
    const f = await fixture();
    const task = f.task('TASK-SENTINEL', ['FILE-SENTINEL.csv']); f.reuse(f.run(task, 'completed', 1), f.saved('SAVED-SENTINEL', 1, 5_417));
    const body = JSON.stringify(await f.read());
    for (const word of ['TASK-SENTINEL', 'FILE-SENTINEL', 'SAVED-SENTINEL', '5417']) { expect(body).toContain(word); expect(f.lines.join('')).not.toContain(word); }
    expect(f.lines.map((line) => JSON.parse(line) as { msg: string }).find(({ msg }) => msg === 'home served')).toMatchObject({ needsYou: 0, running: 0, recentResults: 1, savedTasks: 1 });
  });
});
