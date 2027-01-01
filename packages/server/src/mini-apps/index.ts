// Composition of mini apps (FEAT-125). The registry is supplied lazily because
// it is built from the strategy this returns.

import type { UnnumberedConversationEvent } from '@automate/core';
import type { Logger } from 'pino';
import type { RunStrategy } from '../conversation/run-strategy';
import type { TaskSessionRegistry } from '../conversation/task-session-registry';
import type { DatabaseConnection } from '../db/client';
import type { ExecutionRepository } from '../db/repositories/execution-repository';
import { MiniAppCandidateRepository } from '../db/repositories/mini-app-candidate-repository';
import { MiniAppRepository } from '../db/repositories/mini-app-repository';
import type { TaskRepository } from '../db/repositories/task-repository';
import type { UploadRepository } from '../db/repositories/upload-repository';
import type { DisclosureRunStrategy } from '../disclosure/disclosure-run-strategy';
import type { BudgetLimits } from '../generation/generation-budget';
import { AppChangeService } from './app-change-service';
import { MiniAppRunStrategy } from './mini-app-run-strategy';
import { MiniAppService } from './mini-app-service';

export { APP_CONTENT_HEADERS, buildAppDocument, sendAppDocument } from './app-document';
export { AppChangeService } from './app-change-service';
export { MiniAppRunStrategy } from './mini-app-run-strategy';
export { MiniAppService, type SavedApp } from './mini-app-service';

export interface MiniAppStackDependencies {
  readonly connection: DatabaseConnection;
  readonly withFiles: RunStrategy;
  readonly disclosure: DisclosureRunStrategy;
  readonly uploads: UploadRepository;
  readonly tasks: TaskRepository;
  readonly executions: ExecutionRepository;
  readonly publish: (executionId: number, event: UnnumberedConversationEvent) => void;
  readonly registry: () => Pick<TaskSessionRegistry, 'assertCapacity' | 'start'>;
  readonly logger: Logger;
  readonly limits?: BudgetLimits;
  /** Milliseconds since the epoch. */
  readonly clock?: () => number;
}

/** Build the strategy for every run and the services behind the app routes. */
export function createMiniAppStack(deps: MiniAppStackDependencies) {
  const apps = new MiniAppRepository(deps.connection);
  const candidates = new MiniAppCandidateRepository(deps.connection);
  const { withFiles, disclosure, uploads, tasks, executions, publish, registry, logger } = deps;
  const strategy = new MiniAppRunStrategy({ apps, candidates, executions, withFiles, disclosure, uploads, publish, logger, ...(deps.limits ? { limits: deps.limits } : {}), ...(deps.clock ? { clock: deps.clock } : {}) });
  return { strategy, service: new MiniAppService({ apps, candidates, executions, logger }), changes: new AppChangeService({ apps, tasks, executions, registry, logger }), apps, candidates };
}
export type MiniAppStack = ReturnType<typeof createMiniAppStack>;
