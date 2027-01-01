// Lets a run without files make an app (FEAT-125). It wraps the code generation
// strategy: a task with files goes there unchanged.

import { NO_FILE_SYSTEM_PROMPT, describeOpenProblem, renderAppContract, type UnnumberedConversationEvent } from '@automate/core';
import type { Logger } from 'pino';
import type { BuiltRun, RunStrategy } from '../conversation/run-strategy';
import type { ExecutionRow } from '../db/repositories/execution-repository';
import type { TaskRow } from '../db/repositories/task-repository';
import type { UploadRepository } from '../db/repositories/upload-repository';
import type { DisclosureRunStrategy } from '../disclosure/disclosure-run-strategy';
import { DEFAULT_BUDGET_LIMITS, GenerationBudget, type BudgetLimits } from '../generation/generation-budget';
import { chooseAppSource, type AppSource, type AppSourceDependencies } from './app-source';
import { MiniAppLifecycle } from './mini-app-lifecycle';
import { createSubmitAppTool } from './submit-app-tool';

export interface MiniAppRunStrategyDependencies extends AppSourceDependencies {
  /** Builds runs for tasks with files. */
  readonly withFiles: RunStrategy;
  readonly disclosure: DisclosureRunStrategy;
  readonly uploads: Pick<UploadRepository, 'listByTask'>;
  readonly publish: (executionId: number, event: UnnumberedConversationEvent) => void;
  readonly logger: Pick<Logger, 'info'>;
  readonly limits?: BudgetLimits;
  /** Milliseconds since the epoch. */
  readonly clock?: () => number;
}

const RETRY_NOTE = 'The person tried the current app file and wants it changed. What they wrote follows their original request above.';

/** The app rules, and what is known about the attempt before. */
function applicationText(source: AppSource, execution: ExecutionRow, attemptLimit: number): string[] {
  const existing = source.html !== null;
  return [
    renderAppContract({ attemptLimit, existing }),
    ...(existing && execution.guidance ? [RETRY_NOTE] : []),
    ...(source.problem ? [`What went wrong when the current app file was opened: ${describeOpenProblem(source.problem)}`] : []),
  ];
}

/** Adds `submit_app`, the app rules, and the app's current file to a run without files. */
export class MiniAppRunStrategy implements RunStrategy {
  constructor(private readonly deps: MiniAppRunStrategyDependencies) {}

  cancelBuild(executionId: number): void { this.deps.withFiles.cancelBuild?.(executionId); }

  buildRun(task: TaskRow, execution: ExecutionRow): BuiltRun | Promise<BuiltRun> {
    if (this.deps.uploads.listByTask(task.id).length > 0) return this.deps.withFiles.buildRun(task, execution);
    const { candidates, executions, publish, logger } = this.deps;
    const limits = this.deps.limits ?? DEFAULT_BUDGET_LIMITS;
    const source = chooseAppSource(this.deps, execution);
    const budget = new GenerationBudget({ executionId: execution.id, attempts: candidates, executions, limits, ...(this.deps.clock ? { clock: this.deps.clock } : {}) });
    const lifecycle = new MiniAppLifecycle({ executionId: execution.id, budget, candidates });
    const built = this.deps.disclosure.buildRun(task, execution, {
      guidance: execution.guidance, appText: applicationText(source, execution, limits.maxAttempts), ...(source.html === null ? {} : { appSource: { html: source.html } }),
    });
    const submit = createSubmitAppTool({ executionId: execution.id, candidates, budget, baseVersionNumber: source.baseVersionNumber, cancelled: () => lifecycle.cancelled, publish, logger });
    return { ...built, systemPrompt: NO_FILE_SYSTEM_PROMPT, customTools: [...built.customTools, submit], lifecycle };
  }
}
