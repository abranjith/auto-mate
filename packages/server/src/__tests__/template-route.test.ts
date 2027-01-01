import { afterEach, describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { Value } from '@sinclair/typebox/value';
import { CompatibilityResponseSchema, DeleteTemplateResponseSchema, SavePreviewResponseSchema, TaskHistoryPageSchema, TemplateDetailResponseSchema, describeTrigger } from '@automate/core';
import { createApp } from '../app';
import { createAgentServices } from '../agent/index';
import { ScriptedConnection } from '../agent/testing/scripted-connection';
import type { RevisionInput } from '../db/repositories/template-repository';
import type { VerificationHarness } from './support/verification-harness';
import { acceptedHarness, reuseServices, rows, runSavedToCompletion, stageSimilar, type ReuseServices } from './support/reuse-harness';
import { MONTHS, withSettings } from './support/settings-fixture';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const harnesses: VerificationHarness[] = [];
const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise<void>((resolve) => server.close(() => resolve()));
  await Promise.all(harnesses.splice(0).map((h) => h.dispose()));
});

async function serve(h: VerificationHarness, s: ReuseServices, connection?: ScriptedConnection) {
  const config = { host: '127.0.0.1', port: 0, logLevel: 'silent' as const, maxConcurrentExecutions: 5, allowedOrigins: [], nodeEnv: 'test' };
  const app = createApp({ logger: h.logger, dataRoot: h.store.root, version: 'test', paths: h.store.paths, getSchemaVersion: () => '11', serverConfig: config, ...(connection ? { agent: { services: createAgentServices({ paths: h.store.paths, logger: h.logger, getInstallationId: () => 'installation-1', connection }) } } : {}), conversation: { tasks: h.repos.tasks, executions: h.repos.executions, events: h.repos.events, registry: h.registry, disclosure: h.disclosure, preflight: h.preflight, consents: h.repos.consents }, templates: { templates: s.templates, reuse: h.repos.reuse, history: s.history, executions: h.repos.executions, save: s.save, edit: s.edit, compatibility: s.compatibility, runs: s.runs, repairs: s.repairs } });
  const server = app.listen(0, '127.0.0.1'); servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('No test listener.');
  config.port = address.port;
  const base = `http://127.0.0.1:${address.port}`;
  const send = (method: string, url: string, body?: unknown, origin = base) => fetch(`${base}/api${url}`, { method, headers: { 'content-type': 'application/json', origin }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const get = async (url: string) => { const response = await fetch(`${base}/api${url}`); return { status: response.status, body: await response.json() as unknown }; };
  return { base, send, get };
}
async function setup(options: Parameters<typeof acceptedHarness>[0] = {}) {
  const h = await acceptedHarness(options); harnesses.push(h);
  const s = reuseServices(h);
  return { h, s, http: await serve(h, s) };
}
/** What a stored revision holds, as input for another one without a source run. */
function copyInput(s: ReuseServices, revisionId: number): RevisionInput {
  const row = s.templates.getRevision(revisionId)!;
  return { sourceExecutionId: null, contentDigest: row.contentDigest, entrypoint: row.entrypoint, summary: row.summary, declaredInputs: JSON.parse(row.declaredInputs), declaredOutputs: JSON.parse(row.declaredOutputs), inputContract: JSON.parse(row.inputContract), runtimeFingerprint: row.runtimeFingerprint, runtimeDetail: JSON.parse(row.runtimeDetail), readsWallClock: row.readsWallClock, files: s.templates.listFiles(revisionId).map(({ path, role, content }) => ({ path, role: role as 'script' | 'test' | 'support', content })) };
}
function csv(header: string, rowCount = 30): string {
  const lines = [header];
  for (let index = 1; index <= rowCount; index += 1) lines.push(`${4000 + index},${['North', 'South'][index % 2]},${index + 0.5},r-${index}`);
  return `${lines.join('\n')}\n`;
}

describe('saved-task routes', () => {
  it('saves over HTTP, previews what is kept, and guards the write', async () => {
    const { h, http } = await setup();
    const preview = await http.get(`/executions/${h.execution.id}/save-preview`);
    expect(Value.Check(SavePreviewResponseSchema, preview.body)).toBe(true);
    expect(preview.body).toMatchObject({ saveable: true, defaultName: h.task.name, keeps: { inputs: [{ label: h.upload!.originalFilename, requiredColumns: ['region'] }] } });
    expect((await http.send('POST', `/executions/${h.execution.id}/save`, {}, 'http://elsewhere.invalid')).status).toBe(403);
    expect((await http.send('POST', `/executions/${h.execution.id}/save`, { name: 'x'.repeat(121) })).status).toBe(400);
    expect((await http.send('POST', `/executions/${h.execution.id}/save`, { extra: true })).status).toBe(400);
    const saved = await http.send('POST', `/executions/${h.execution.id}/save`, { name: 'Monthly' });
    expect(saved.status).toBe(201);
    const again = await http.send('POST', `/executions/${h.execution.id}/save`, {});
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ error: { code: 'EXECUTION_ALREADY_SAVED' } });
  });

  it('stores and returns the time by hand, and refuses one that is out of range or sent with a revision', async () => {
    const { h, http } = await setup();
    const url = `/executions/${h.execution.id}/save`;
    for (const manualMinutes of [0, 6_001, 1.5, -5, '90']) expect((await http.send('POST', url, { manualMinutes })).status, String(manualMinutes)).toBe(400);
    const combined = await http.send('POST', url, { templateId: 1, manualMinutes: 90 });
    expect(combined.status).toBe(400);
    expect(await combined.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
    expect([rows(h, 'task_template'), rows(h, 'template_revision')]).toEqual([0, 0]);
    const saved = await (await http.send('POST', url, { name: 'Monthly', manualMinutes: 90 })).json() as { template: { id: number } };
    const detail = await http.get(`/templates/${saved.template.id}`);
    expect(Value.Check(TemplateDetailResponseSchema, detail.body)).toBe(true);
    expect(detail.body).toMatchObject({ template: { manualMinutes: 90 } });
  });

  it('answers an incompatible file with a 200 report, and refuses to start it with 409', async () => {
    const { h, s, http } = await setup();
    const template = s.save.save(h.execution.id, { name: 'Monthly' });
    const upload = await stageSimilar(h, 'renamed.csv', csv('order_id,area,amount,ref'));
    const check = await http.get(`/templates/${template.template.id}/compatibility?uploadIds=${upload.id}&timeZone=UTC`);
    expect(check.status).toBe(200);
    expect(Value.Check(CompatibilityResponseSchema, check.body)).toBe(true);
    const body = check.body as { report: { status: string }; digest: string; asOf: unknown };
    expect(body.report.status).toBe('incompatible');
    const start = await http.send('POST', `/templates/${template.template.id}/runs`, { uploadIds: [upload.id], compatibilityDigest: body.digest, asOf: body.asOf });
    expect(start.status).toBe(409);
    expect(await start.json()).toMatchObject({ error: { code: 'INPUTS_INCOMPATIBLE' } });
    for (const query of ['uploadIds=abc', `uploadIds=${upload.id},${upload.id}`, `uploadIds=${upload.id}&extra=2`, `uploadIds=${upload.id}&asOfDate=2999-01-01&timeZone=UTC`, `uploadIds=${upload.id}&timeZone=Mars/Olympus`]) expect((await http.get(`/templates/${template.template.id}/compatibility?${query}`)).status, query).toBe(400);
    expect((await http.get(`/templates/999/compatibility?uploadIds=${upload.id}`)).status).toBe(404);
  });

  it('serves the list, detail, runs, and revision, with code only on the revision route', async () => {
    const { h, s, http } = await setup();
    const template = s.save.save(h.execution.id, { name: 'Monthly' });
    const upload = await stageSimilar(h, 'oct.csv', csv('order_id,region,amount,ref'));
    const first = await runSavedToCompletion(h, s, template.template.id, upload.id);
    const replay = s.runs.replay(first.execution.id);
    await h.settledPhases(replay.id);
    const list = await http.get('/templates');
    expect(list.body).toMatchObject({ items: [{ id: template.template.id, name: 'Monthly', currentRevisionNumber: 1, revisionCount: 1, runCount: 1 }], hasMore: false });
    const detail = await http.get(`/templates/${template.template.id}`);
    expect(Value.Check(TemplateDetailResponseSchema, detail.body)).toBe(true);
    const runs = await http.get(`/templates/${template.template.id}/runs`);
    expect(Value.Check(TaskHistoryPageSchema, runs.body)).toBe(true);
    expect((runs.body as { items: { task: { id: number } }[] }).items.map((item) => item.task.id)).toEqual([first.task.id]);
    const code = s.templates.listFiles(template.revision.id).find((file) => file.path === 'main.py')!.content;
    for (const url of ['/templates', `/templates/${template.template.id}`, `/templates/${template.template.id}/runs`, `/executions/${h.execution.id}/save-preview`]) expect(JSON.stringify((await http.get(url)).body), url).not.toContain(code);
    expect(JSON.stringify((await http.get(`/template-revisions/${template.revision.id}`)).body)).toContain(JSON.stringify(code).slice(1, -1));
    for (const url of ['/templates/999', '/template-revisions/999', '/templates/999/runs']) expect((await http.get(url)).status, url).toBe(404);
    for (const url of ['/templates?limit=51', '/templates?cursor=abc', '/templates?sort=name']) expect((await http.get(url)).status, url).toBe(400);
  });

  it('deletes a saved task and keeps its runs, labelled from the snapshots', async () => {
    const { h, s, http } = await setup();
    const template = s.save.save(h.execution.id, { name: 'Monthly' });
    const upload = await stageSimilar(h, 'oct.csv', csv('order_id,region,amount,ref'));
    const run = await runSavedToCompletion(h, s, template.template.id, upload.id);
    const artifacts = h.repos.artifacts.listByExecution(run.execution.id).length;
    expect((await http.send('DELETE', `/templates/${template.template.id}`, undefined, 'http://elsewhere.invalid')).status).toBe(403);
    const removed = await http.send('DELETE', `/templates/${template.template.id}`);
    const body = await removed.json();
    expect(Value.Check(DeleteTemplateResponseSchema, body)).toBe(true);
    expect(body).toEqual({ templateId: template.template.id, removed: { revisions: 1 }, runsKept: 1 });
    expect(h.repos.executions.getById(run.execution.id)!.status).toBe('completed');
    expect(h.repos.artifacts.listByExecution(run.execution.id)).toHaveLength(artifacts);
    const timeline = s.history.listRuns(run.task.id, { limit: 20 }).items[0]!;
    expect(timeline.reuse).toEqual({ kind: 'run', templateId: null, templateName: 'Monthly', revisionNumber: 1 });
    expect(describeTrigger(timeline.trigger, { hasGuidance: false, reuseKind: timeline.reuse?.kind })).toBe('Ran your saved task');
    expect((await http.send('DELETE', `/templates/${template.template.id}`)).status).toBe(404);
  });
});

describe('editing and restoring over HTTP (FEAT-121)', () => {
  it('edits what is given, returns the same detail as GET, and keeps the original request', async () => {
    const { h, s, http } = await setup();
    const { template } = s.save.save(h.execution.id, { name: 'Monthly', manualMinutes: 45 });
    const url = `/templates/${template.id}`;
    const response = await http.send('PATCH', url, { name: '  New name ', description: '<b>Mine</b>' });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(Value.Check(TemplateDetailResponseSchema, body)).toBe(true);
    expect(body).toEqual((await http.get(url)).body);
    expect(body).toMatchObject({ template: { name: 'New name', description: '<b>Mine</b>', request: h.task.description, manualMinutes: 45 } });
    expect((await http.get('/templates')).body).toMatchObject({ items: [{ name: 'New name' }] });
    expect(await (await http.send('PATCH', url, { description: null, manualMinutes: null })).json()).toMatchObject({ template: { name: 'New name', description: h.task.description, manualMinutes: null } });
  });

  it('accepts the longest name and description, and refuses anything else without changing the saved task', async () => {
    const { h, s, http } = await setup();
    const { template } = s.save.save(h.execution.id, { name: 'Monthly' });
    const url = `/templates/${template.id}`;
    const before = s.templates.getById(template.id);
    for (const body of [{}, { name: '' }, { name: '   ' }, { name: 'x'.repeat(121) }, { name: null }, { description: 'x'.repeat(2_001) }, { name: 'X', extra: 1 }, { manualMinutes: 0 }, { manualMinutes: 6_001 }, { manualMinutes: 1.5 }, { manualMinutes: '90' }]) {
      const response = await http.send('PATCH', url, body);
      expect({ status: response.status, body: await response.json() }, JSON.stringify(body).slice(0, 60)).toMatchObject({ status: 400, body: { error: { code: 'VALIDATION_ERROR' } } });
    }
    expect((await http.send('PATCH', url, { name: 'X' }, 'http://elsewhere.invalid')).status).toBe(403);
    expect((await http.send('PATCH', '/templates/999', { name: 'X' })).status).toBe(404);
    expect(s.templates.getById(template.id)).toEqual(before);
    expect((await http.send('PATCH', url, { name: 'x'.repeat(120), description: 'x'.repeat(2_000) })).status).toBe(200);
  });

  it('restores an earlier revision with 201, and answers each refusal with its own status', async () => {
    const { h, s, http } = await setup();
    const { template, revision } = s.save.save(h.execution.id, { name: 'Monthly' });
    const second = s.connection.db.transaction((tx) => s.templates.appendRevision(tx, template.id, { ...copyInput(s, revision.id), summary: 'Second' }));
    const url = (id: number) => `/templates/${template.id}/revisions/${id}/restore`;
    for (const [target, body, status, code] of [[revision.id, { currentRevisionNumber: 1 }, 409, 'TEMPLATE_CHANGED'], [second.id, { currentRevisionNumber: 2 }, 400, 'VALIDATION_ERROR'], [revision.id, {}, 400, 'VALIDATION_ERROR'], [revision.id, { currentRevisionNumber: 2, extra: 1 }, 400, 'VALIDATION_ERROR'], [999, { currentRevisionNumber: 2 }, 404, 'TEMPLATE_REVISION_NOT_FOUND']] as const) {
      const response = await http.send('POST', url(target), body);
      expect({ status: response.status, body: await response.json() }, code).toMatchObject({ status, body: { error: { code } } });
    }
    expect((await http.send('POST', url(revision.id), { currentRevisionNumber: 2 }, 'http://elsewhere.invalid')).status).toBe(403);
    expect(rows(h, 'template_revision')).toBe(2);
    const restored = await http.send('POST', url(revision.id), { currentRevisionNumber: 2 });
    expect(restored.status).toBe(201);
    const body = await restored.json();
    expect(Value.Check(TemplateDetailResponseSchema, body)).toBe(true);
    expect(body).toMatchObject({ currentRevision: { number: 3 }, revisions: [{ number: 3, restoredFromRevisionNumber: 1, sourceExecutionId: null }, { number: 2, restoredFromRevisionNumber: null }, { number: 1, sourceExecutionId: h.execution.id }] });
  });
});

describe('settings over HTTP (FEAT-121)', () => {
  it('returns them with the saved task, refuses a bad value with its label, and starts with a good one', async () => {
    const { h, s, http } = await setup(withSettings([MONTHS]));
    const { template } = s.save.save(h.execution.id, { name: 'Monthly' });
    const detail = (await http.get(`/templates/${template.id}`)).body;
    expect(Value.Check(TemplateDetailResponseSchema, detail)).toBe(true);
    expect(detail).toMatchObject({ currentRevision: { settings: [MONTHS] } });
    const upload = await stageSimilar(h, 'oct.csv', csv('order_id,region,amount,ref'));
    const check = (await http.get(`/templates/${template.id}/compatibility?uploadIds=${upload.id}&timeZone=UTC`)).body as { digest: string; asOf: unknown };
    const start = (settings: unknown) => http.send('POST', `/templates/${template.id}/runs`, { uploadIds: [upload.id], compatibilityDigest: check.digest, asOf: check.asOf, settings });
    const tables = ['task', 'execution', 'execution_input_binding', 'execution_reuse', 'code_version'];
    const before = tables.map((table) => rows(h, table));
    for (const settings of [{ months: 0 }, { months: '12' }, { months: [12] }, { months: null }, { weeks: 12 }, [12], 12]) {
      const response = await start(settings);
      expect({ status: response.status, body: await response.json() }, JSON.stringify(settings)).toMatchObject({ status: 400, body: { error: { code: 'VALIDATION_ERROR' } } });
    }
    expect(await (await start({ months: 61 })).json()).toMatchObject({ error: { message: 'Older than must be a whole number from 1 to 60.' } });
    expect(tables.map((table) => rows(h, table))).toEqual(before);
    const started = await start({ months: 12 });
    expect(started.status).toBe(201);
    const { execution } = await started.json() as { execution: { id: number } };
    expect(h.repos.executions.getById(execution.id)!.settingValues).toBe('{"months":12}');
  });
});

describe('with no AI service connected (FEAT-116)', () => {
  it('refuses both kinds of repair before anything is written, and still runs saved code', async () => {
    const { h, s } = await setup();
    const http = await serve(h, s, new ScriptedConnection());
    const template = s.save.save(h.execution.id, { name: 'Monthly' });
    const upload = await stageSimilar(h, 'oct.csv', csv('order_id,region,amount,ref'));
    const counts = () => ['task', 'execution', 'disclosure_consent'].map((table) => rows(h, table));
    const before = counts();
    const consent = { consentId: 1, payloadDigest: 'a'.repeat(64) };
    for (const [url, body] of [[`/templates/${template.template.id}/repairs`, { uploadIds: [upload.id], mapping: { columns: [], sheets: [], decisions: [], note: null }, consent }], [`/executions/${h.execution.id}/repair`, { consent }]] as const) {
      const response = await http.send('POST', url, body);
      expect({ status: response.status, body: await response.json() }, url).toMatchObject({ status: 409, body: { error: { code: 'AGENT_AUTH_UNAVAILABLE' } } });
    }
    expect(counts()).toEqual(before);
    const check = (await http.get(`/templates/${template.template.id}/compatibility?uploadIds=${upload.id}&timeZone=UTC`)).body as { digest: string; asOf: unknown };
    const started = await http.send('POST', `/templates/${template.template.id}/runs`, { uploadIds: [upload.id], compatibilityDigest: check.digest, asOf: check.asOf });
    expect(started.status).toBe(201);
    const { execution } = await started.json() as { execution: { id: number } };
    await h.settledPhases(execution.id);
    await h.approve(execution.id);
    await h.scriptRun.run(execution.id, new AbortController().signal);
    h.review.review(execution.id, { verdict: 'accepted' });
    expect((await http.send('POST', `/executions/${execution.id}/replay`, {})).status).toBe(201);
  });
});

describe('FEAT-111 boundaries', () => {
  const files = (root: string): string[] => readdirSync(root).flatMap((name) => { const full = path.join(root, name); return statSync(full).isDirectory() ? files(full) : full.endsWith('.ts') ? [full] : []; });
  it('no saved-task module imports the agent or builds a prompt', () => {
    for (const file of files(path.join(SRC, 'reuse'))) expect(readFileSync(file, 'utf8'), file).not.toMatch(/from '\.\.\/agent|assemblePromptContext/);
  });
  it('packages/core/src/reuse imports no Node built-in', () => {
    for (const file of files(path.join(SRC, '..', '..', 'core', 'src', 'reuse'))) expect(readFileSync(file, 'utf8'), file).not.toMatch(/from 'node:/);
  });
  it('only ExecutionInputs turns an upload\'s stored name into a path a script reads', () => {
    for (const dir of ['generation', 'verification', 'execution']) for (const file of files(path.join(SRC, dir)).filter((name) => !name.endsWith('execution-inputs.ts'))) {
      for (const line of readFileSync(file, 'utf8').split('\n').filter((text) => text.includes('storedFilename'))) expect(line, file).not.toMatch(/join\(|resolveWithin\(|resolve\(|`[^`]*\$\{[^}]*storedFilename/);
    }
  });
});
