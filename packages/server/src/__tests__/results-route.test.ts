import { afterEach, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import { Value } from '@sinclair/typebox/value';
import { ResultsPageSchema, type ApiError, type ArtifactListResponse, type ArtifactView, type ExecutionStatus, type ResultsPage } from '@automate/core';
import { createApp } from '../app';
import { ArtifactService } from '../artifacts/artifact-service';
import { getArtifactConfig, getServerConfig } from '../config/env';
import type { NewArtifactRow } from '../db/repositories/artifact-repository';
import { artifactRow, createRunFixture, type RunFixture } from './support/artifact-fixtures';
import { capturingLogger } from './support/history-app';

const servers: Server[] = []; const fixtures: RunFixture[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); }
  fixtures.splice(0).forEach((fixture) => fixture.store.dispose());
});

/** Serve the artifact routes over one run, with a way to add tasks and outputs. */
async function fixture() {
  const f = createRunFixture(); fixtures.push(f);
  const { logger, lines } = capturingLogger();
  const settings = getArtifactConfig({}); const config = getServerConfig({});
  const service = new ArtifactService({ paths: f.store.paths, artifacts: f.artifacts, scriptRuns: f.scriptRuns, executions: f.executions, tasks: f.tasks, config: settings, maxInflatedBytes: 1 << 30 });
  const app = createApp({ logger, dataRoot: f.store.root, version: 'test', getSchemaVersion: () => '1', paths: f.store.paths, artifacts: { artifacts: service, root: f.store.root, config, maxTablePageRows: settings.maxTablePageRows } });
  const server = app.listen(0, '127.0.0.1'); servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('No port');
  config.port = address.port;
  const base = `http://127.0.0.1:${address.port}`;
  const add = (owner: RunFixture, row: Partial<NewArtifactRow> = {}): number => { const [id] = f.artifacts.allocateIds(1); f.artifacts.insertMany([artifactRow(owner, id!, row)]); return id!; };
  const get = (query = '') => fetch(`${base}/api/artifacts${query}`);
  return { f, base, lines, add, get, read: async (query = '') => (await get(query)).json() as Promise<ResultsPage> };
}

describe('GET /api/artifacts', () => {
  it('returns an empty page when nothing was made yet', async () => {
    expect(await (await fixture()).read()).toEqual({ items: [], nextCursor: null, hasMore: false });
  });

  it('lists the outputs of accepted, failed, and rejected runs, each with what became of its run', async () => {
    const t = await fixture(); const statuses: ExecutionStatus[] = ['completed', 'failed', 'rejected'];
    for (const status of statuses) {
      const owner = createRunFixture({ store: t.f.store }); t.add(owner);
      t.f.store.connection.client.prepare('update execution set status = ? where id = ?').run(status, owner.executionId);
    }
    const page = await t.read();
    expect(Value.Check(ResultsPageSchema, page)).toBe(true);
    expect(page.items.map((item) => [item.run.status, item.run.runNumber, item.task.name])).toEqual(statuses.reverse().map((status) => [status, 1, 'Summarize sales by month']));
  });

  it('pages by cursor, 20 at a time unless asked otherwise', async () => {
    const t = await fixture(); const ids = Array.from({ length: 21 }, () => t.add(t.f)).reverse();
    const first = await t.read();
    expect([first.items.length, first.hasMore, first.nextCursor]).toEqual([20, true, String(ids[19])]);
    const second = await t.read(`?cursor=${first.nextCursor}`);
    expect([second.items.map((item) => item.artifact.id), second.hasMore, second.nextCursor]).toEqual([[ids[20]], false, null]);
    expect((await t.read('?limit=1')).items.map((item) => item.artifact.id)).toEqual([ids[0]]);
  });

  it('applies the search, the type group, and the dates, and ignores a blank search', async () => {
    const t = await fixture();
    const table = t.add(t.f, { title: 'Sales', registeredAt: new Date(5_000_000) }); const picture = t.add(t.f, { title: 'Sales', type: 'image', registeredAt: new Date(6_000_000) });
    const ids = async (query: string) => (await t.read(query)).items.map((item) => item.artifact.id);
    expect(await ids('?q=%20sales%20&type=tables')).toEqual([table]);
    expect(await ids('?from=6000')).toEqual([picture]);
    expect(await ids('?before=6000')).toEqual([table]);
    expect(await ids('?q=%20%20')).toEqual([picture, table]);
  });

  it.each(['limit=51', 'limit=0', 'type=csv', 'from=-1', 'from=2026-12-01', 'cursor=0', 'cursor=99999999999999999999', 'page=2', 'type=tables&type=text', 'favorites=1', 'favorites=false', `q=${'x'.repeat(201)}`])('refuses ?%s with the standard error', async (query) => {
    const response = await (await fixture()).get(`?${query}`);
    expect(response.status).toBe(400);
    expect((await response.json() as ApiError).error).toMatchObject({ code: 'VALIDATION_ERROR', message: expect.any(String) });
  });

  it('never sends a location, and never logs a word of the person\'s', async () => {
    const t = await fixture();
    t.f.store.connection.client.prepare("update task set name = 'TASK-SENTINEL'").run();
    t.add(t.f, { title: 'TITLE-SENTINEL', filename: 'FILE-SENTINEL.csv', description: 'ABOUT-SENTINEL' });
    const text = await (await t.get('?q=SENTINEL')).text();
    const root = t.f.store.root;
    for (const form of [root, root.replaceAll('\\', '/'), root.replaceAll('\\', '\\\\'), `artifacts/${t.f.taskId}/1.csv`]) expect(text).not.toContain(form);
    for (const word of ['TASK-SENTINEL', 'TITLE-SENTINEL', 'FILE-SENTINEL', 'ABOUT-SENTINEL']) expect(text).toContain(word);
    expect(t.lines.join('')).not.toContain('SENTINEL');
    expect(t.lines.map((line) => JSON.parse(line) as { msg: string }).find(({ msg }) => msg === 'results page served')).toMatchObject({ count: 1, hasMore: false, type: null, hasQuery: true, hasDates: false });
  });
});

describe('PUT /api/artifacts/:id/favorite', () => {
  /** Send a mark as the app's own page does, unless told otherwise. */
  const put = (base: string, id: number | string, body: unknown, origin = base) => fetch(`${base}/api/artifacts/${id}/favorite`, { method: 'PUT', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) });

  it('sets the state it is given, and every way to read the output agrees', async () => {
    const t = await fixture(); const id = t.add(t.f); t.add(t.f);
    const states = async () => {
      const view = await (await fetch(`${t.base}/api/artifacts/${id}`)).json() as ArtifactView;
      const run = await (await fetch(`${t.base}/api/executions/${t.f.executionId}/artifacts`)).json() as ArtifactListResponse;
      return [view.favorite, run.artifacts.find((artifact) => artifact.id === id)?.favorite, (await t.read('?favorites=true')).items.map((item) => item.artifact.id)];
    };
    expect(await states()).toEqual([false, false, []]);
    for (const favorite of [true, true, false]) {
      const response = await put(t.base, id, { favorite });
      expect([response.status, await response.json()]).toEqual([200, { id, favorite }]);
      expect(await states()).toEqual([favorite, favorite, favorite ? [id] : []]);
    }
    expect(t.lines.map((line) => JSON.parse(line) as { msg: string }).find(({ msg }) => msg === 'favorite set')).toMatchObject({ artifactId: id, favorite: true });
  });

  it.each([{}, { favorite: 'yes' }, { favorite: 1 }, { favorite: true, extra: 1 }, []])('refuses the body %j', async (body) => {
    const t = await fixture(); const id = t.add(t.f); const response = await put(t.base, id, body);
    expect([response.status, (await response.json() as ApiError).error.code]).toEqual([400, 'VALIDATION_ERROR']);
    expect(t.f.artifacts.getById(id)?.favorite).toBe(false);
  });

  it('answers 404 for an output that is gone, and 400 for an id that is not one', async () => {
    const t = await fixture();
    const missing = await put(t.base, 999, { favorite: true });
    expect([missing.status, (await missing.json() as ApiError).error.code]).toEqual([404, 'ARTIFACT_NOT_FOUND']);
    expect((await put(t.base, 'x', { favorite: true })).status).toBe(400);
  });

  it('refuses another website and changes nothing', async () => {
    const t = await fixture(); const id = t.add(t.f);
    const response = await put(t.base, id, { favorite: true }, 'https://attacker.example');
    expect((await response.json() as ApiError).error.code).toBe('ORIGIN_REJECTED');
    expect(t.f.artifacts.getById(id)?.favorite).toBe(false);
  });
});
