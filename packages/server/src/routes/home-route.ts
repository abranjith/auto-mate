import { Router } from 'express';
import { HOME_SECTION_LIMIT, ValidationError, type HomeSummary } from '@automate/core';
import type { Logger } from 'pino';
import type { HistoryRepository } from '../db/repositories/history-repository';
import type { HomeRepository } from '../db/repositories/home-repository';

export interface HomeRouteDependencies {
  history: Pick<HistoryRepository, 'listTasks'>;
  home: HomeRepository;
  logger: Pick<Logger, 'debug'>;
}

/** Read everything the page shows. The reads are synchronous and in one turn, so the parts agree with each other. */
function summarize({ history, home }: HomeRouteDependencies): HomeSummary {
  const { items, hasMore } = history.listTasks({ group: 'needs_you', limit: HOME_SECTION_LIMIT });
  return {
    needsYou: { items, hasMore },
    runningCount: home.countRunning(),
    recentResults: home.listRecentResults(HOME_SECTION_LIMIT),
    savedTasks: home.listSavedTasks(HOME_SECTION_LIMIT),
    numbers: home.getNumbers(),
  };
}

/** The home page's one read. @param deps Where the parts come from. @returns A router with `GET /api/home`. */
export function homeRoute(deps: HomeRouteDependencies): Router {
  const router = Router();
  router.get('/api/home', (request, response, next) => {
    try {
      if (Object.keys(request.query).length > 0) throw new ValidationError('Home does not accept query parameters.');
      const summary = summarize(deps);
      deps.logger.debug({ needsYou: summary.needsYou.items.length, running: summary.runningCount, recentResults: summary.recentResults.items.length, savedTasks: summary.savedTasks.items.length }, 'home served');
      response.json(summary);
    } catch (cause) { next(cause); }
  });
  return router;
}
