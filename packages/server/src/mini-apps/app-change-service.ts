// Starts the run that changes an app (FEAT-125).

import { AutoMateError, MiniAppHasOpenChangeError, type ChangeAppRequest, type ChangeAppResponse } from '@automate/core';
import type { Logger } from 'pino';
import type { TaskSessionRegistry } from '../conversation/task-session-registry';
import type { ExecutionRepository } from '../db/repositories/execution-repository';
import type { MiniAppRepository } from '../db/repositories/mini-app-repository';
import type { TaskRepository } from '../db/repositories/task-repository';

export interface AppChangeServiceDependencies {
  readonly apps: MiniAppRepository;
  readonly tasks: TaskRepository;
  readonly executions: ExecutionRepository;
  readonly registry: () => Pick<TaskSessionRegistry, 'assertCapacity' | 'start'>;
  readonly logger: Pick<Logger, 'info'>;
}

/** Creates a linked task for a change and starts it. */
export class AppChangeService {
  constructor(private readonly deps: AppChangeServiceDependencies) {}

  /**
   * Ask the AI to change an app.
   * @throws MiniAppHasOpenChangeError while another change is unfinished; EXECUTION_LIMIT_REACHED when too much is running.
   */
  start(appId: number, { request, timeZone }: ChangeAppRequest): ChangeAppResponse {
    const { apps, tasks, executions, logger } = this.deps;
    const registry = this.deps.registry();
    apps.require(appId);
    registry.assertCapacity();
    // The open-change check and the link are in one transaction, so two requests cannot both start.
    const created = tasks.createWithExecution(request, (taskId, _executionId, tx) => {
      const open = apps.findOpenChange(appId, tx);
      if (open) throw new MiniAppHasOpenChangeError(open.executionId);
      apps.linkTask(tx, taskId, appId);
    }, timeZone);
    try { registry.start(created.execution, created.task); }
    catch (cause) {
      executions.markSettled(created.execution.id, { status: 'failed', errorCode: cause instanceof AutoMateError ? cause.code : 'TASK_START_FAILED', errorMessage: 'The change could not start. Ask for it again.' });
      throw cause;
    }
    logger.info({ appId, executionId: created.execution.id }, 'app change started');
    return { taskId: created.task.id, executionId: created.execution.id };
  }
}
