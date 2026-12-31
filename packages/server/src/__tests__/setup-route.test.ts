import { afterEach, describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { ReviewResponseSchema, SetupStateSchema } from '@automate/core';
import { Value } from '@sinclair/typebox/value';
import type { FakePythonRun } from '../execution/testing/fake-python-runner';
import { startFullApp, type FullApp } from './support/history-app';

const apps: FullApp[] = [];
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); });

async function boot(options: Parameters<typeof startFullApp>[0] = {}) {
  const full = await startFullApp(options); apps.push(full);
  const post = (url: string, body: unknown, origin = full.base) => fetch(`${full.base}/api${url}`, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) });
  const count = (table: string) => (full.h.store.connection.client.prepare(`select count(*) n from ${table}`).get() as { n: number }).n;
  return { ...full, post, count, counts: () => ['task', 'execution', 'disclosure_consent'].map(count), disconnect: () => { full.connection.saved.clear(); } };
}
const producing: FakePythonRun = { onRun: (request) => {
  writeFileSync(path.join(request.env.AUTOMATE_OUTPUT_DIR!, 'totals.csv'), 'a\n');
  writeFileSync(path.join(request.env.AUTOMATE_OUTPUT_DIR!, 'manifest.json'), JSON.stringify({ artifacts: [{ filename: 'totals.csv', type: 'csv', title: 'T', description: '' }] }));
} };
/** The app with one run that waits for a verdict. */
async function atReview() {
  const f = await boot({ pythonRuns: [{}, {}, producing] });
  await f.h.runToGate(); await f.h.approve();
  await f.h.scriptRun.run(f.h.execution.id, new AbortController().signal);
  return f;
}

describe('the setup endpoints', () => {
  it('serves the state uncached and records events', async () => {
    const f = await boot();
    const response = await fetch(`${f.base}/api/setup`);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(Value.Check(SetupStateSchema, await response.json())).toBe(true);
    const seen = await f.post('/setup/events', { event: 'disclosure_seen' });
    expect(seen.status).toBe(200);
    expect(await seen.json()).toMatchObject({ steps: expect.arrayContaining([{ id: 'what_is_sent', done: true }]) });
  });

  it.each([[{ event: 'nonsense' }], [{}], [{ event: 'finished', extra: 1 }], [[]]])('refuses %j with 400 and records nothing', async (body) => {
    const f = await boot();
    const response = await f.post('/setup/events', body);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
    expect(f.h.store.connection.client.prepare("select key from app_meta where key like 'setup.%'").all()).toEqual([]);
  });

  it('refuses another website, and a confirmation with nothing connected', async () => {
    const f = await boot();
    expect((await f.post('/setup/events', { event: 'finished' }, 'http://elsewhere.invalid')).status).toBe(403);
    f.disconnect();
    const refused = await f.post('/setup/events', { event: 'provider_confirmed' });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: { code: 'AGENT_AUTH_UNAVAILABLE' } });
  });

  it('confirms the provider when a check works, and not when it is refused', async () => {
    const f = await boot();
    f.connection.answer = () => 'refused';
    await f.post('/agent/check', {});
    expect((await f.setup.state()).currentStep).toBe('connect');
    f.connection.answer = () => 'works';
    await f.post('/agent/check', {});
    expect((await f.setup.state()).currentStep).toBe('what_is_sent');
  });
});

describe('a sample task', () => {
  it('is remembered when it starts, and an unknown sample changes nothing', async () => {
    const f = await boot();
    const plain = await f.post('/tasks', { prompt: 'Hello', sampleId: 'nonsense' });
    expect(plain.status).toBe(201);
    expect((await f.setup.state()).sampleTask).toBeNull();
    const created = await f.post('/tasks', { prompt: 'Hello', sampleId: 'potholes' });
    const { task, execution } = await created.json() as { task: { id: number }; execution: { id: number } };
    expect((await f.setup.state()).sampleTask).toMatchObject({ taskId: task.id, executionId: execution.id });
  });

  it('completes the step when its result is accepted over HTTP', async () => {
    const f = await atReview();
    f.setup.recordSample('potholes', f.h.task.id);
    expect((await f.post(`/executions/${f.h.execution.id}/review`, { verdict: 'accepted' })).status).toBe(200);
    expect((await f.setup.state()).steps).toContainEqual({ id: 'sample', done: true });
  });

  it('is not completed by accepting some other task', async () => {
    const f = await atReview();
    await f.post(`/executions/${f.h.execution.id}/review`, { verdict: 'accepted' });
    expect((await f.setup.state()).steps).toContainEqual({ id: 'sample', done: false });
  });

  it('accepts the result even when setup cannot record it', async () => {
    const f = await atReview();
    f.setup.onAccepted = () => { throw new Error('locked'); };
    const response = await f.post(`/executions/${f.h.execution.id}/review`, { verdict: 'accepted' });
    expect(await response.json()).toEqual({ status: 'completed', retryExecutionId: null });
  });
});

describe('with no AI service connected', () => {
  it('refuses a new task and a retry before anything is written', async () => {
    const f = await boot(); f.disconnect();
    const before = f.counts();
    for (const [url, body] of [['/tasks', { prompt: 'Hello' }], [`/executions/${f.h.execution.id}/retry`, {}]] as const) {
      const response = await f.post(url, body);
      expect(response.status, url).toBe(409);
      expect(await response.json(), url).toMatchObject({ error: { code: 'AGENT_AUTH_UNAVAILABLE' } });
    }
    expect(f.counts()).toEqual(before);
  });

  it('keeps a rejection and its words, starts no run, and points to setup', async () => {
    const f = await atReview(); f.disconnect();
    const before = f.count('execution');
    const response = await f.post(`/executions/${f.h.execution.id}/review`, { verdict: 'rejected', feedback: 'Leave out refunds.' });
    const body: unknown = await response.json();
    expect(Value.Check(ReviewResponseSchema, body)).toBe(true);
    expect(body).toEqual({ status: 'rejected', retryExecutionId: null, nextSteps: ['connect_provider'] });
    expect(f.h.repos.executions.getById(f.h.execution.id)).toMatchObject({ status: 'rejected', reviewFeedback: 'Leave out refunds.' });
    expect(f.count('execution')).toBe(before);
  });

  it('still accepts a result, and still starts a retry once connected again', async () => {
    const f = await atReview(); f.disconnect();
    expect((await f.post(`/executions/${f.h.execution.id}/review`, { verdict: 'accepted' })).status).toBe(200);
    const g = await atReview();
    const response = await g.post(`/executions/${g.h.execution.id}/review`, { verdict: 'rejected', feedback: 'Again.' });
    expect((await response.json() as { retryExecutionId: number }).retryExecutionId).toBeGreaterThan(0);
  });
});
