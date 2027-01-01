import { afterEach, describe, expect, it } from 'vitest';
import { MAX_APP_DATA_BYTES, type AppCandidate, type AppDetail, type AppListPage, type AppVersionPage, type RunRecord, type RunTimelinePage, type TaskCounts } from '@automate/core';
import { APP_CONTENT_HEADERS } from '../../mini-apps/index';
import { MiniAppRepository } from '../../db/repositories/mini-app-repository';
import { openDatabase } from '../../db/client';
import { capturingLogger } from '../support/history-app';
import { appHtml, session, startMiniApps, submitStep, type Answer, type MiniApps } from '../support/mini-app-harness';

const apps: MiniApps[] = [];
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); });
async function start(options: Parameters<typeof startMiniApps>[0] = {}) { const app = await startMiniApps(options); apps.push(app); return app; }
const code = (answer: Answer) => (answer.body as { error?: { code: string } }).error?.code;
const ELSEWHERE = { origin: 'https://attacker.example' };
const VERSIONS = 'select version_number n, html, sha256, restored_from_version_number restored, source_execution_id source from mini_app_version where app_id = ? order by version_number';

describe('the app a run made', () => {
  it('gives its facts without its HTML, and its page with the helper and every protective header', async () => {
    const app = await start(); const id = await app.ask();
    const view = await app.call<AppCandidate>('GET', `/api/executions/${id}/app`);
    expect(view.body).toEqual({ name: 'Tip calculator', summary: 'Works out a tip.', attempt: 1, byteSize: appHtml().length, sha256: app.digest(appHtml()), openCheck: 'pending', openProblem: null, app: null, outdated: false });
    const page = await app.call<string>('GET', `/api/executions/${id}/app/content`);
    expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(page.body).toContain('automate-app-hello');
    expect(page.body.endsWith(appHtml().slice('<!doctype html>'.length))).toBe(true);
    for (const [status, path] of [[200, id], [404, 9_999], [400, 'x']] as const) {
      const answer = await app.call('GET', `/api/executions/${path}/app/content`);
      expect(answer.status).toBe(status);
      for (const [name, value] of Object.entries(APP_CONTENT_HEADERS)) expect(answer.headers.get(name), `${status} ${name}`).toBe(value);
    }
  });

  it('answers 404 for a run that made no app', async () => {
    const app = await start({ scripts: () => [session()] }); const id = await app.ask();
    expect((await app.call('GET', `/api/executions/${id}/app`)).status).toBe(404);
  });

  it('stores a failed check with only its safe parts, and a later pass replaces it', async () => {
    const app = await start(); const id = await app.ask();
    const failed = await app.check(id, { kind: 'error', errorName: 'my secret words', line: 7, directive: 'typed text' });
    expect(failed.body).toMatchObject({ openCheck: 'failed', openProblem: { kind: 'error', line: 7 } });
    expect(JSON.stringify(app.rows('select * from mini_app_candidate'))).not.toMatch(/my secret|typed text/);
    expect((await app.check(id)).body).toMatchObject({ openCheck: 'passed', openProblem: null });
  });

  it.each([
    ['a digest of another file', { sha256: 'a'.repeat(64), result: 'passed' }],
    ['an unknown field, such as a message', { sha256: null, result: 'failed', problem: { kind: 'error', message: 'secret' } }],
    ['a failure without a problem', { sha256: null, result: 'failed' }],
    ['a pass with a problem', { sha256: null, result: 'passed', problem: { kind: 'timeout' } }],
  ])('refuses %s', async (_, body) => {
    const app = await start(); const id = await app.ask();
    const answer = await app.call('POST', `/api/executions/${id}/app/open-check`, { ...body, sha256: body.sha256 ?? app.digest(appHtml()) });
    expect(answer.status).toBe(400);
    expect(app.rows('select open_check c from mini_app_candidate')).toEqual([{ c: 'pending' }]);
  });
});

describe('keeping an app', () => {
  it('creates the app, its first version, and its events, under the person\'s name', async () => {
    const app = await start(); const id = await app.ask(); await app.check(id);
    expect((await app.keep(id, '  My tips ')).body).toEqual({ status: 'completed', retryExecutionId: null, savedApp: { appId: 1, versionNumber: 1 } });
    expect(await app.detail(1)).toMatchObject({ name: 'My tips', pinned: false, version: { number: 1, summary: 'Works out a tip.' }, data: { stored: false, revision: 0 }, openChange: null });
    expect(app.rows(VERSIONS, 1)).toEqual([{ n: 1, html: appHtml(), sha256: app.digest(appHtml()), restored: null, source: id }]);
    expect(app.h.repos.events.listAfter(id, 0, 100).events.slice(-3).map(({ type }) => type)).toEqual(['review_decided', 'app_saved', 'state_changed']);
    const run = app.h.repos.executions.getById(id)!;
    expect((await app.call<RunRecord>('GET', `/api/executions/${id}/record`)).body.app).toEqual({ id: 1, name: 'My tips', versionNumber: 1 });
    expect((await app.call<RunTimelinePage>('GET', `/api/tasks/${run.taskId}/runs`)).body.items[0]!.app).toEqual({ id: 1, name: 'My tips', versionNumber: 1 });
    expect((await app.call<{ counts: TaskCounts }>('GET', `/api/tasks/${run.taskId}`)).body.counts.apps).toEqual(['My tips']);
  });

  it('uses the AI\'s name when the person typed none', async () => {
    const app = await start(); const id = await app.ask(); await app.check(id); await app.keep(id);
    expect((await app.detail(1)).name).toBe('Tip calculator');
  });

  it.each([['blank', '   '], ['81 characters', 'n'.repeat(81)]])('refuses a %s name', async (_, name) => {
    const app = await start(); const id = await app.ask(); await app.check(id);
    expect((await app.keep(id, name)).status).toBe(400);
    expect(app.h.repos.executions.getById(id)!.status).toBe('awaiting_review');
  });

  it('refuses one that was not opened, or did not open properly', async () => {
    const app = await start(); const id = await app.ask();
    expect(code(await app.keep(id))).toBe('MINI_APP_NOT_CHECKED');
    await app.check(id, { kind: 'timeout' });
    expect(await app.keep(id)).toMatchObject({ status: 409 });
    expect(app.rows('select id from mini_app')).toEqual([]);
  });

  it('refuses a second answer, so one app is made', async () => {
    const app = await start(); const id = await app.ask(); await app.check(id);
    const answers = await Promise.all([app.keep(id), app.keep(id)]);
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(app.rows('select id from mini_app')).toHaveLength(1);
    expect(code(await app.check(id))).toBe('REVIEW_NOT_PENDING');
  });

  it('leaves nothing behind when a step fails partway', async () => {
    const app = await start(); const id = await app.ask(); await app.check(id);
    app.h.store.connection.client.exec("create trigger stop_link before insert on mini_app_task begin select raise(abort, 'stop'); end");
    expect((await app.keep(id)).status).toBe(500);
    for (const table of ['mini_app', 'mini_app_version', 'mini_app_task']) expect(app.rows(`select * from ${table}`), table).toEqual([]);
    expect(app.h.repos.executions.getById(id)!.status).toBe('awaiting_review');
  });

  it('keeps the app when its task is deleted, and deletes a file that was never kept', async () => {
    const app = await start(); const { appId, executionId } = await app.makeApp();
    await app.call('DELETE', `/api/tasks/${app.h.repos.executions.getById(executionId)!.taskId}`);
    expect(app.rows(VERSIONS, appId)).toMatchObject([{ n: 1, source: null, html: appHtml() }]);
    expect(app.rows('select * from mini_app_task')).toEqual([]);
    const other = await app.ask('Another', session(submitStep()));
    await app.call('POST', `/api/executions/${other}/abort`);
    await app.deletion.delete(app.h.repos.executions.getById(other)!.taskId);
    expect(app.rows('select id from mini_app_candidate')).toEqual([]);
  });
});

describe('the list of apps', () => {
  it('pages newest first, and a new app does not move the next page', async () => {
    const app = await start(); const store = new MiniAppRepository(app.h.store.connection);
    const add = (name: string) => store.transaction((tx) => store.appendVersion(tx, store.create(tx, name).id, { html: appHtml(), sha256: 'a'.repeat(64), byteSize: 1, summary: 's', sourceExecutionId: null }));
    for (let n = 1; n <= 21; n += 1) add(`App ${n}`);
    const first = (await app.call<AppListPage>('GET', '/api/apps')).body;
    expect([first.items.length, first.items[0]!.name, first.nextCursor, first.hasMore]).toEqual([20, 'App 21', '2', true]);
    add('App 22');
    expect((await app.call<AppListPage>('GET', `/api/apps?cursor=${first.nextCursor}`)).body).toEqual({ items: [{ id: 1, name: 'App 1', summary: 's', versionNumber: 1, pinned: false }], nextCursor: null, hasMore: false });
    for (const query of ['limit=51', 'limit=0', 'cursor=x', 'page=2']) expect((await app.call('GET', `/api/apps?${query}`)).status, query).toBe(400);
    expect((await app.call<AppListPage>('GET', '/api/apps?limit=50')).body.items).toHaveLength(22);
  });
});

describe('what an app saves', () => {
  it.each([['nested values', { items: [{ done: true, tags: ['a', null] }], n: 1.5 }], ['null', null], ['other languages', 'Żółć 日本 🙂'], ['a false value', false]])('keeps %s', async (_, value) => {
    const app = await start(); const { appId } = await app.makeApp();
    expect(await app.data(appId)).toEqual({ value: null, revision: 0, updatedAt: null });
    expect((await app.save(appId, value, 0)).body).toMatchObject({ revision: 1 });
    expect(await app.data(appId)).toMatchObject({ value, revision: 1 });
  });

  it('measures the value itself, to the byte', async () => {
    const app = await start(); const { appId } = await app.makeApp();
    const exact = 'é'.repeat((MAX_APP_DATA_BYTES - 2) / 2);
    expect((await app.save(appId, exact, 0)).status).toBe(200);
    expect(await app.save(appId, `${exact}x`, 1)).toMatchObject({ status: 413 });
    expect((await app.data(appId)).revision).toBe(1);
  });

  it('takes one of two saves that started from the same data', async () => {
    const app = await start(); const { appId } = await app.makeApp();
    const answers = await Promise.all([app.save(appId, 'a', 0), app.save(appId, 'b', 0)]);
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(code(answers.find(({ status }) => status === 409)!)).toBe('MINI_APP_DATA_CONFLICT');
  });

  it('refuses an unknown app, a missing value, and a request from another page', async () => {
    const app = await start(); const { appId } = await app.makeApp();
    expect(code(await app.save(99, 1, 0))).toBe('MINI_APP_NOT_FOUND');
    expect((await app.call('GET', '/api/apps/99/data')).status).toBe(404);
    expect((await app.call('PUT', `/api/apps/${appId}/data`, { expectedRevision: 0 })).status).toBe(400);
    expect((await app.call('PUT', `/api/apps/${appId}/data`, { value: 1, expectedRevision: 0, appId: 2 })).status).toBe(400);
    expect((await app.call('PUT', `/api/apps/${appId}/data`, { value: 1, expectedRevision: 0 }, ELSEWHERE)).status).toBe(403);
  });

  it('survives reopening the database, and never reaches a log', async () => {
    const { logger, lines } = capturingLogger();
    const app = await start({ logger }); const { appId } = await app.makeApp('NAME-SENTINEL', appHtml());
    await app.save(appId, 'DATA-SENTINEL', 0); await app.save(appId, 'DATA-SENTINEL 2', 0);
    await app.call('GET', `/api/apps/${appId}/data/export`);
    const again = openDatabase(app.h.store.paths);
    try { expect(new MiniAppRepository(again).getData(appId)).toMatchObject({ value: '"DATA-SENTINEL"', revision: 1 }); } finally { again.close(); }
    expect(lines.join('')).not.toMatch(/DATA-SENTINEL|NAME-SENTINEL|HTML-SENTINEL/);
  });

  it.each([['Tips', "filename*=UTF-8''Tips%20data.json"], ['../..\\a"b\r\nX: 1', 'attachment'], ['Żółć 日本', "filename*=UTF-8''"]])('exports the exact value for an app called %s', async (name, disposition) => {
    const app = await start(); const { appId } = await app.makeApp(name);
    await app.save(appId, { b: ['é'] }, 0);
    const file = await app.call<unknown>('GET', `/api/apps/${appId}/data/export`);
    expect(file.body).toEqual({ b: ['é'] });
    expect(file.headers.get('content-disposition')).toContain(disposition);
    expect(file.headers.get('content-disposition')).not.toMatch(/[\r\n]|\.\.\//);
    expect(file.headers.get('x-content-type-options')).toBe('nosniff');
    expect(file.headers.get('x')).toBeNull();
  });

  it('has no export when nothing is stored, or the app is unknown', async () => {
    const app = await start(); const { appId } = await app.makeApp();
    for (const id of [appId, 99]) expect((await app.call('GET', `/api/apps/${id}/data/export`)).status).toBe(404);
  });

  it('clears the data so that an open tab cannot write it back', async () => {
    const app = await start(); const { appId } = await app.makeApp(); await app.save(appId, 'old', 0);
    const clear = (expectedRevision: number) => app.call<{ revision: number }>('DELETE', `/api/apps/${appId}/data`, { expectedRevision });
    expect((await clear(0)).status).toBe(409);
    expect((await clear(1)).body.revision).toBe(2);
    expect(await app.detail(appId)).toMatchObject({ data: { stored: false, byteSize: 0, revision: 2 } });
    expect((await app.save(appId, 'old', 1)).status).toBe(409);
    expect((await clear(1)).status).toBe(409);
    expect((await clear(2)).body.revision).toBe(3);
  });
});

describe('going back to an earlier version', () => {
  async function three() {
    const app = await start(); const { appId } = await app.makeApp('Tips', appHtml('one'));
    for (const word of ['two', 'three']) { const id = await app.change(appId, `Say ${word}`, appHtml(word)); await app.check(id); await app.keep(id); }
    return { app, appId, restore: (versionNumber: number, expectedCurrent: number) => app.call<AppDetail>('POST', `/api/apps/${appId}/restore`, { versionNumber, expectedCurrent }) };
  }

  it('copies it forward, and changes neither the others nor the data', async () => {
    const { app, appId, restore } = await three(); await app.save(appId, { kept: 1 }, 0);
    const before = app.rows(VERSIONS, appId);
    expect((await restore(1, 3)).body.version.number).toBe(4);
    const after = app.rows<{ html: string }>(VERSIONS, appId);
    expect(after.slice(0, 3)).toEqual(before);
    expect(after[3]).toMatchObject({ n: 4, html: appHtml('one'), sha256: app.digest(appHtml('one')), restored: 1, source: null });
    expect(await app.data(appId)).toMatchObject({ value: { kept: 1 }, revision: 1 });
    expect((await app.call<string>('GET', `/api/apps/${appId}/content`)).body).toContain('<p>one</p>');
    const list = (query: string) => app.call<AppVersionPage>('GET', `/api/apps/${appId}/versions?${query}`);
    const page = (await list('limit=3')).body;
    expect([page.items.map(({ number, restoredFrom }) => [number, restoredFrom]), page.nextCursor]).toEqual([[[4, 1], [3, null], [2, null]], '2']);
    expect((await list('cursor=2')).body.items.map(({ number }) => number)).toEqual([1]);
  });

  it('refuses an unknown version, the current one, an outdated page, and a second press', async () => {
    const { app, appId, restore } = await three();
    expect(code(await restore(9, 3))).toBe('MINI_APP_VERSION_NOT_FOUND');
    expect((await restore(3, 3)).status).toBe(400);
    expect(code(await restore(1, 2))).toBe('MINI_APP_CHANGED');
    expect((await Promise.all([restore(1, 3), restore(1, 3)])).map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(app.rows(VERSIONS, appId)).toHaveLength(4);
  });

  it('makes a change that was started before no longer fit', async () => {
    const { app, appId, restore } = await three();
    const id = await app.change(appId, 'Bigger buttons', appHtml('four')); await app.check(id);
    await restore(1, 3);
    expect((await app.call<AppCandidate>('GET', `/api/executions/${id}/app`)).body).toMatchObject({ outdated: true, app: { id: appId, name: 'Tips' } });
    expect(code(await app.keep(id))).toBe('MINI_APP_CHANGED');
    expect(app.h.repos.executions.getById(id)!.status).toBe('awaiting_review');
  });
});

describe('deleting an app', () => {
  it('removes its versions and data, and keeps its conversations', async () => {
    const app = await start(); const { appId, executionId } = await app.makeApp(); await app.save(appId, 1, 0);
    expect((await app.call('DELETE', `/api/apps/${appId}`, {})).body).toEqual({ appId, versions: 1 });
    for (const table of ['mini_app', 'mini_app_version', 'mini_app_data']) expect(app.rows(`select * from ${table}`), table).toEqual([]);
    expect(app.rows('select app_id a from mini_app_task')).toEqual([{ a: null }]);
    expect((await app.call<RunRecord>('GET', `/api/executions/${executionId}/record`)).body.app).toEqual({ id: null, name: 'Tip calculator', versionNumber: null });
    expect((await app.call('DELETE', `/api/apps/${appId}`, {})).status).toBe(404);
    expect((await app.call('GET', `/api/apps/${appId}/content`)).status).toBe(404);
    await app.call('POST', `/api/executions/${executionId}/retry`, {}); await app.settle();
    expect(app.rows('select error_code e from execution order by id desc limit 1')).toEqual([{ e: 'MINI_APP_NOT_FOUND' }]);
  });

  it('waits until an open change is finished, and names that run', async () => {
    const app = await start(); const { appId } = await app.makeApp(); const id = await app.change(appId, 'Bigger', appHtml('b'));
    expect(code(await app.call('DELETE', `/api/apps/${appId}`, {}))).toBe('MINI_APP_HAS_OPEN_CHANGE');
    expect((await app.detail(appId)).openChange).toMatchObject({ executionId: id, status: 'awaiting_review' });
    await app.call('POST', `/api/executions/${id}/abort`);
    expect((await app.call('DELETE', `/api/apps/${appId}`, {})).status).toBe(200);
  });
});

describe('pinning an app', () => {
  it('lists the newest pin first, keeps its place when repeated, and stops at twelve', async () => {
    const app = await start(); const time = { now: new Date('2027-01-01T00:00:00Z') };
    const store = new MiniAppRepository(app.h.store.connection, () => time.now);
    const ids = Array.from({ length: 13 }, (_, n) => store.transaction((tx) => { const row = store.create(tx, `App ${n + 1}`); store.appendVersion(tx, row.id, { html: appHtml(), sha256: 'a'.repeat(64), byteSize: 1, summary: 's', sourceExecutionId: null }); return row.id; }));
    for (const id of ids.slice(0, 12)) { time.now = new Date(time.now.getTime() + 1000); store.setPinned(id, true); }
    const pin = (id: number, pinned: boolean) => app.call<AppDetail & { error?: { message: string } }>('PUT', `/api/apps/${id}/pin`, { pinned });
    const names = async () => (await app.call<{ items: { name: string }[] }>('GET', '/api/apps/pinned')).body.items.map(({ name }) => name);
    expect((await names()).slice(0, 2)).toEqual(['App 12', 'App 11']);
    const refused = await pin(13, true);
    expect([refused.status, refused.body.error!.message]).toEqual([400, 'At most 12 apps can be pinned. Unpin one first.']);
    expect((await pin(1, true)).body.pinned).toBe(true);
    expect((await names()).at(-1)).toBe('App 1');
    expect((await pin(1, false)).body.pinned).toBe(false); expect((await pin(1, false)).status).toBe(200);
    await app.call('DELETE', '/api/apps/12', {});
    expect(await names()).toHaveLength(10);
    expect((await pin(99, true)).status).toBe(404);
  });
});

it('refuses every change that comes from another page', async () => {
  const app = await start(); const { appId, executionId } = await app.makeApp();
  const changes: [string, string, unknown][] = [
    ['POST', `/api/executions/${executionId}/app/open-check`, {}], ['DELETE', `/api/apps/${appId}`, {}], ['PUT', `/api/apps/${appId}/pin`, { pinned: true }], ['DELETE', `/api/apps/${appId}/data`, { expectedRevision: 0 }],
    ['POST', `/api/apps/${appId}/restore`, { versionNumber: 1, expectedCurrent: 1 }], ['POST', `/api/apps/${appId}/changes`, { request: 'x' }],
  ];
  for (const [method, path, body] of changes) expect((await app.call(method, path, body, ELSEWHERE)).status, `${method} ${path}`).toBe(403);
});
