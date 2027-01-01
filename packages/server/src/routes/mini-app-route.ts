// Mini app routes (FEAT-125). The two content routes are the only ones that send
// an app's HTML. They set their protective headers before anything can fail, so
// an error carries them too. Every changing route has the Origin/Host guard.

import { Value } from '@sinclair/typebox/value';
import { Router, type NextFunction, type Response } from 'express';
import {
  AppPageQuerySchema, ChangeAppRequestSchema, ClearAppDataRequestSchema, HISTORY_PAGE_DEFAULT, MAX_APP_CHANGE_CHARS, OpenCheckRequestSchema, PinAppRequestSchema, RestoreAppVersionRequestSchema, SaveAppDataRequestSchema,
  ValidationError, buildContentDisposition, type ChangeAppRequest, type OpenCheckRequest, type SaveAppDataRequest,
} from '@automate/core';
import type { ServerConfig } from '../config/env';
import type { AppPageOptions } from '../db/repositories/mini-app-repository';
import { originGuard } from '../middleware/origin-guard';
import { APP_CONTENT_HEADERS, sendAppDocument, type AppChangeService, type MiniAppService } from '../mini-apps/index';

export interface MiniAppRouteDependencies {
  readonly service: MiniAppService;
  readonly changes: AppChangeService;
  readonly config: ServerConfig;
  /** Refuses new AI work when no AI service is connected. */
  readonly assertConnected?: () => Promise<void>;
}

function idOf(raw: unknown): number {
  const id = Number(raw);
  if (!/^[1-9][0-9]*$/.test(String(raw)) || !Number.isSafeInteger(id)) throw new ValidationError('The id must be a positive integer.');
  return id;
}
function bodyOf<T>(schema: Parameters<typeof Value.Check>[0], body: unknown, message: string): T {
  if (!Value.Check(schema, body ?? {})) throw new ValidationError(message);
  return body as T;
}
function pageOf(query: unknown): AppPageOptions {
  if (!Value.Check(AppPageQuerySchema, query)) throw new ValidationError('Page parameters are invalid. Limit must be between 1 and 50.');
  return { limit: query.limit ? Number(query.limit) : HISTORY_PAGE_DEFAULT, ...(query.cursor ? { cursor: idOf(query.cursor) } : {}) };
}

/** Run a handler, sending its result as JSON or passing its error on. */
function handle(response: Response, next: NextFunction, action: () => unknown, status = 200): void {
  try { const body = action(); response.status(status).json(body); } catch (cause) { next(cause); }
}

/** Send an app's page. The headers come first: an error must carry them too. */
function sendPage(response: Response, next: NextFunction, html: () => string): void {
  for (const [name, value] of Object.entries(APP_CONTENT_HEADERS)) response.setHeader(name, value);
  try { sendAppDocument(response, html()); } catch (cause) { next(cause); }
}

/** The file a run made: its facts, its page, and whether it opened. */
function candidateRoutes(router: Router, { service, config }: MiniAppRouteDependencies): void {
  router.get('/api/executions/:id/app', (request, response, next) => handle(response, next, () => service.candidate(idOf(request.params.id))));
  router.get('/api/executions/:id/app/content', (request, response, next) => sendPage(response, next, () => service.candidateHtml(idOf(request.params.id))));
  router.post('/api/executions/:id/app/open-check', originGuard(config), (request, response, next) => handle(response, next, () => service.recordOpenCheck(
    idOf(request.params.id), bodyOf<OpenCheckRequest>(OpenCheckRequestSchema, request.body, 'The result of the check is not valid.'))));
}

/** What the app saved: read, replace, export, and clear. */
function dataRoutes(router: Router, { service, config }: MiniAppRouteDependencies): void {
  const guard = originGuard(config);
  router.get('/api/apps/:id/data', (request, response, next) => handle(response, next, () => service.data(idOf(request.params.id))));
  router.put('/api/apps/:id/data', guard, (request, response, next) => handle(response, next, () => {
    const { value, expectedRevision } = bodyOf<SaveAppDataRequest>(SaveAppDataRequestSchema, request.body, 'The data to keep is not valid.');
    return service.saveData(idOf(request.params.id), value, expectedRevision);
  }));
  router.delete('/api/apps/:id/data', guard, (request, response, next) => handle(response, next, () => service.clearData(
    idOf(request.params.id), bodyOf<{ expectedRevision: number }>(ClearAppDataRequestSchema, request.body, 'The request to clear the data is not valid.').expectedRevision)));
  router.get('/api/apps/:id/data/export', (request, response, next) => {
    try {
      const file = service.exportData(idOf(request.params.id));
      response.setHeader('Content-Type', 'application/json; charset=utf-8');
      response.setHeader('Content-Disposition', buildContentDisposition('attachment', `${file.name} data.json`));
      response.setHeader('Cache-Control', 'no-store');
      response.end(file.text);
    } catch (cause) { next(cause); }
  });
}

/** Changing an app, and going back to an earlier version. */
function versionRoutes(router: Router, deps: MiniAppRouteDependencies): void {
  const guard = originGuard(deps.config);
  router.get('/api/apps/:id/versions', (request, response, next) => handle(response, next, () => deps.service.versions(idOf(request.params.id), pageOf(request.query))));
  router.post('/api/apps/:id/restore', guard, (request, response, next) => handle(response, next, () => {
    const { versionNumber, expectedCurrent } = bodyOf<{ versionNumber: number; expectedCurrent: number }>(RestoreAppVersionRequestSchema, request.body, 'Choose the version to go back to.');
    return deps.service.restore(idOf(request.params.id), versionNumber, expectedCurrent);
  }, 201));
  router.post('/api/apps/:id/changes', guard, async (request, response, next) => {
    try {
      const id = idOf(request.params.id);
      const change = bodyOf<ChangeAppRequest>(ChangeAppRequestSchema, request.body, `Say what to change, in at most ${MAX_APP_CHANGE_CHARS.toLocaleString('en-US')} characters.`);
      await deps.assertConnected?.();
      response.status(201).json(deps.changes.start(id, change));
    } catch (cause) { next(cause); }
  });
}

/** Every mini app route. */
export function miniAppRoute(deps: MiniAppRouteDependencies): Router {
  const router = Router();
  const { service } = deps;
  const guard = originGuard(deps.config);
  candidateRoutes(router, deps);
  router.get('/api/apps', (request, response, next) => handle(response, next, () => service.list(pageOf(request.query))));
  // Before `/api/apps/:id`, which would read `pinned` as an id.
  router.get('/api/apps/pinned', (_request, response, next) => handle(response, next, () => service.pinned()));
  router.get('/api/apps/:id', (request, response, next) => handle(response, next, () => service.detail(idOf(request.params.id))));
  router.delete('/api/apps/:id', guard, (request, response, next) => handle(response, next, () => service.delete(idOf(request.params.id))));
  router.get('/api/apps/:id/content', (request, response, next) => sendPage(response, next, () => service.html(idOf(request.params.id))));
  router.put('/api/apps/:id/pin', guard, (request, response, next) => handle(response, next, () => service.setPinned(
    idOf(request.params.id), bodyOf<{ pinned: boolean }>(PinAppRequestSchema, request.body, 'Say whether to pin the app.').pinned)));
  dataRoutes(router, deps);
  versionRoutes(router, deps);
  return router;
}
