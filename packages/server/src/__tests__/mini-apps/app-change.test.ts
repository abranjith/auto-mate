import { afterEach, describe, expect, it } from 'vitest';
import { capturingLogger } from '../support/history-app';
import { ANSWER, appHtml, session, startMiniApps, submitStep, type MiniApps } from '../support/mini-app-harness';

const apps: MiniApps[] = [];
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); });
async function start(options: Parameters<typeof startMiniApps>[0] = {}) { const app = await startMiniApps(options); apps.push(app); return app; }
/** The app file inside the newest prompt, or null. */
const sentFile = (app: MiniApps) => /\[CURRENT APP FILE\]\n([\s\S]*?)\n\n\[APPLICATION CONTEXT\]/.exec(app.lastPrompt())?.[1] ?? null;

describe('asking for a change', () => {
  it('sends the request and the current file, in that order, and nothing the app saved', async () => {
    const { logger, lines } = capturingLogger();
    const app = await start({ logger }); const { appId } = await app.makeApp('Tips', appHtml('one'));
    await app.save(appId, 'DATA-SENTINEL', 0);
    await app.change(appId, 'REQUEST-SENTINEL', appHtml('two'));
    expect(app.lastPrompt().startsWith(`[USER REQUEST]\nREQUEST-SENTINEL\n\n[CURRENT APP FILE]\n${appHtml('one')}\n\n[APPLICATION CONTEXT]\nAPP RULES`)).toBe(true);
    expect(app.lastPrompt()).toContain('CURRENT APP FILE above is the app as it is now');
    expect(app.lastPrompt()).not.toContain('DATA-SENTINEL');
    expect(JSON.stringify(app.rows('select payload from conversation_event'))).not.toContain('DATA-SENTINEL');
    expect(lines.join('')).not.toMatch(/DATA-SENTINEL|REQUEST-SENTINEL/);
  });

  it('adds version 2, keeps the data and version 1, and can rename the app', async () => {
    const app = await start(); const { appId } = await app.makeApp('Tips', appHtml('one')); await app.save(appId, { a: 1 }, 0);
    const first = app.rows('select * from mini_app_version');
    const id = await app.change(appId, 'Say two', appHtml('two')); await app.check(id);
    expect((await app.keep(id)).body.savedApp).toEqual({ appId, versionNumber: 2 });
    expect(app.rows('select * from mini_app_version where version_number = 1')).toEqual(first);
    expect(await app.detail(appId)).toMatchObject({ name: 'Tips', version: { number: 2 }, data: { revision: 1, stored: true }, openChange: null });
    const again = await app.change(appId, 'Say three', appHtml('three')); await app.check(again); await app.keep(again, 'Better tips');
    expect(await app.detail(appId)).toMatchObject({ name: 'Better tips', version: { number: 3 } });
  });

  it('refuses a second change while one is open, also when both are sent at once', async () => {
    const app = await start(); const { appId } = await app.makeApp();
    const ask = () => app.call<{ error?: { code: string } }>('POST', `/api/apps/${appId}/changes`, { request: 'Bigger' });
    const answers = await Promise.all([ask(), ask()]);
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(answers.find(({ status }) => status === 409)!.body.error!.code).toBe('MINI_APP_HAS_OPEN_CHANGE');
    expect(app.rows('select * from mini_app_task where app_id = ?', appId)).toHaveLength(2);
    await app.settle();
  });

  it.each([['blank', '  '], ['too long', 'x'.repeat(8_001)]])('refuses a %s request', async (_, request) => {
    const app = await start(); const { appId } = await app.makeApp();
    expect((await app.call('POST', `/api/apps/${appId}/changes`, { request })).status).toBe(400);
  });

  it('refuses an unknown app, and any change while no AI service is connected', async () => {
    const app = await start(); const { appId } = await app.makeApp();
    expect((await app.call('POST', '/api/apps/99/changes', { request: 'x' })).status).toBe(404);
    app.connection.saved.clear();
    expect((await app.call('POST', `/api/apps/${appId}/changes`, { request: 'x' })).status).toBe(409);
    expect(app.rows('select * from task where description = ?', 'x')).toEqual([]);
  });
});

describe('which file the AI starts from', () => {
  it('a new app\'s retry starts from the rejected file, with what went wrong', async () => {
    const app = await start(); const id = await app.ask('Make tips', session(submitStep(appHtml('first'))));
    await app.check(id, { kind: 'error', errorName: 'TypeError', line: 3 });
    app.h.provider.enqueue([session(submitStep(appHtml('second')))]);
    const { retryExecutionId } = (await app.reject(id, 'FEEDBACK-WORDS')).body; await app.settle();
    expect(sentFile(app)).toBe(appHtml('first'));
    expect(app.lastPrompt().startsWith('[USER REQUEST]\nMake tips\n\nFEEDBACK-WORDS\n\n[CURRENT APP FILE]')).toBe(true);
    expect(app.lastPrompt()).toMatch(/\[APPLICATION CONTEXT\]\nWhat went wrong when the current app file was opened: The app stopped with an error \(TypeError\) on line 3\./);
    expect(app.h.repos.executions.getById(retryExecutionId!)).toMatchObject({ status: 'awaiting_review', retryOfExecutionId: id, trigger: 'feedback' });
  });

  it('a new app\'s rejected file is still used when the attempt after it failed', async () => {
    const app = await start(); const id = await app.ask('Make tips', session(submitStep(appHtml('first')))); await app.check(id);
    app.h.provider.enqueue([{ events: [], result: { outcome: 'failed', stopReason: 'error', usage: { turns: 0 } } }]);
    const failed = (await app.reject(id)).body.retryExecutionId!; await app.settle();
    app.h.provider.enqueue([ANSWER]);
    await app.call('POST', `/api/executions/${failed}/retry`, {}); await app.settle();
    expect(sentFile(app)).toBe(appHtml('first'));
  });

  it('a change\'s retry starts from the rejected file while the app has not changed', async () => {
    const app = await start(); const { appId } = await app.makeApp('Tips', appHtml('one'));
    const id = await app.change(appId, 'Say two', appHtml('two')); await app.check(id);
    app.h.provider.enqueue([ANSWER]); await app.reject(id); await app.settle();
    expect(sentFile(app)).toBe(appHtml('two'));
  });

  it('and from the current version once it has', async () => {
    const app = await start(); const { appId } = await app.makeApp('Tips', appHtml('one'));
    const second = await app.change(appId, 'Say two', appHtml('two')); await app.check(second); await app.keep(second);
    const id = await app.change(appId, 'Say three', appHtml('three')); await app.check(id, { kind: 'timeout' });
    await app.call('POST', `/api/apps/${appId}/restore`, { versionNumber: 1, expectedCurrent: 2 });
    app.h.provider.enqueue([session(submitStep(appHtml('four')))]);
    const retry = (await app.reject(id)).body.retryExecutionId!; await app.settle();
    expect(sentFile(app)).toBe(appHtml('one'));
    expect(app.lastPrompt()).not.toContain('What went wrong');
    await app.check(retry);
    expect((await app.keep(retry)).body.savedApp).toEqual({ appId, versionNumber: 4 });
  });

  it('a failed change and a rerun of a kept run start from the current version', async () => {
    const app = await start(); const { appId, executionId } = await app.makeApp('Tips', appHtml('one'));
    app.h.provider.enqueue([session(submitStep('<p>no doctype</p>'))]);
    const failed = (await app.call<{ executionId: number }>('POST', `/api/apps/${appId}/changes`, { request: 'Two' })).body.executionId; await app.settle();
    expect(app.h.repos.executions.getById(failed)!.errorCode).toBe('MINI_APP_NOT_READY');
    for (const id of [failed, executionId]) {
      app.h.provider.enqueue([ANSWER]);
      await app.call('POST', `/api/executions/${id}/retry`, {}); await app.settle();
      expect(sentFile(app), `run ${id}`).toBe(appHtml('one'));
    }
  });
});
