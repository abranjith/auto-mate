// FEAT-125 TASK-011: a mini app's whole life over HTTP, with a restart in the middle.
import { afterEach, expect, it } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type { AppDetail, AppVersionPage } from '@automate/core';
import { openDatabase } from '../db/client';
import { MiniAppCandidateRepository } from '../db/repositories/mini-app-candidate-repository';
import { MiniAppRepository } from '../db/repositories/mini-app-repository';
import { ExecutionRepository } from '../db/repositories/execution-repository';
import { MiniAppService } from '../mini-apps/index';
import { miniAppRoute } from '../routes/mini-app-route';
import { capturingLogger } from './support/history-app';
import { appHtml, BROKEN_HTML, session, startMiniApps, submitStep, type MiniApps } from './support/mini-app-harness';

const SENTINELS = /HTML-(ONE|TWO)|NAME-SENTINEL|SUMMARY-SENTINEL|DATA-SENTINEL|REQUEST-SENTINEL/;
const closers: (() => Promise<void>)[] = [];
afterEach(async () => { for (const close of closers.splice(0).reverse()) await close(); });

/** What a newly started server finds in the same data folder: new repositories over a new connection. */
async function readAfterRestart(app: MiniApps, appId: number) {
  app.h.registry.reconcileOnStartup();
  const connection = openDatabase(app.h.store.paths);
  const service = new MiniAppService({ apps: new MiniAppRepository(connection), candidates: new MiniAppCandidateRepository(connection), executions: new ExecutionRepository(connection), logger: app.h.logger });
  const web = express().use(express.json()).use(miniAppRoute({ service, changes: app.h.miniApps.changes, config: app.config }));
  const server: Server = web.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  closers.push(async () => { await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }); connection.close(); });
  const read = async (path: string) => { const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/apps/${appId}${path}`); return response.text(); };
  return { detail: JSON.parse(await read('')) as AppDetail, data: JSON.parse(await read('/data')) as { value: unknown }, html: await read('/content') };
}

it('goes from a request to a deleted app, without Python and without a word of the app in a log', async () => {
  const { logger, lines } = capturingLogger();
  const logLines: string[] = [];
  const app = await startMiniApps({ logger, logLines }); closers.push(() => app.close());
  const details = { name: 'NAME-SENTINEL', summary: 'SUMMARY-SENTINEL' };

  const first = await app.ask('REQUEST-SENTINEL', session(submitStep(BROKEN_HTML, details), submitStep(appHtml('HTML-ONE'), details)));
  expect(app.rows('select attempt, status from mini_app_candidate order by attempt')).toEqual([{ attempt: 1, status: 'refused' }, { attempt: 2, status: 'passed' }]);
  expect((await app.keep(first)).status).toBe(409);
  expect((await app.check(first)).body.openCheck).toBe('passed');
  const appId = (await app.keep(first, 'NAME-SENTINEL kept')).body.savedApp!.appId;
  expect((await app.save(appId, { note: 'DATA-SENTINEL' }, 0)).status).toBe(200);

  const reread = await readAfterRestart(app, appId);
  expect(reread.detail).toMatchObject({ name: 'NAME-SENTINEL kept', version: { number: 1 } });
  expect(reread.data.value).toEqual({ note: 'DATA-SENTINEL' });
  expect(reread.html).toContain('HTML-ONE');

  const second = await app.change(appId, 'REQUEST-SENTINEL two', appHtml('HTML-TWO'));
  await app.check(second);
  expect((await app.keep(second)).body.savedApp).toEqual({ appId, versionNumber: 2 });
  expect((await app.call<string>('GET', `/api/apps/${appId}/content`)).body).toContain('HTML-TWO');
  expect((await app.data(appId)).value).toEqual({ note: 'DATA-SENTINEL' });

  expect((await app.call('POST', `/api/apps/${appId}/restore`, { versionNumber: 1, expectedCurrent: 2 })).status).toBe(201);
  expect((await app.call<string>('GET', `/api/apps/${appId}/content`)).body).toContain('HTML-ONE');
  expect((await app.call<AppVersionPage>('GET', `/api/apps/${appId}/versions`)).body.items.map(({ number, restoredFrom }) => [number, restoredFrom])).toEqual([[3, 1], [2, null], [1, null]]);

  const { revision } = await app.data(appId);
  expect((await app.call('DELETE', `/api/apps/${appId}/data`, { expectedRevision: revision })).status).toBe(200);
  expect((await app.data(appId)).value).toBeNull();
  expect((await app.call('DELETE', `/api/apps/${appId}`)).body).toEqual({ appId, versions: 3 });
  expect((await app.call('GET', `/api/apps/${appId}`)).status).toBe(404);
  for (const table of ['mini_app', 'mini_app_version', 'mini_app_data']) expect(app.rows(`select * from ${table}`)).toEqual([]);

  expect(app.h.provider.sessions).toHaveLength(2);
  for (const table of ['code_version', 'verification_run', 'script_run']) expect(app.rows(`select * from ${table}`)).toEqual([]);
  expect(app.h.runner).toMatchObject({ requests: [] });
  expect(app.rows<{ payload: string }>("select payload from conversation_event where kind <> 'user_prompt'").map(({ payload }) => payload).join('')).not.toMatch(SENTINELS);
  expect([...lines, ...logLines].length).toBeGreaterThan(0);
  expect([...lines, ...logLines].join('')).not.toMatch(SENTINELS);
});
