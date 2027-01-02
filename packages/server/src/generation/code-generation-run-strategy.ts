// ---------------------------------------------------------------------------
// `CodeGenerationRunStrategy` (FEAT-106 TASK-010).
//
// It WRAPS FEAT-105's `DisclosureRunStrategy`; it does not replace it. The
// inner strategy still verifies consent, renders the approved context from the
// consent snapshot, records the one `context` transmission receipt, and owns
// the single `assemblePromptContext` call — this strategy only adds the code
// contract (as application text) and a retry's guidance (as the person's
// words) to that same call, then registers the generation tools beside
// `request_clarification`.
//
// Order matters: consent is verified BEFORE any fixture is written, so a
// revoked or stale approval stops the run with nothing on disk and the
// provider never opened. Tasks without files never come here: `MiniAppRunStrategy`
// (FEAT-125) builds their runs.
// ---------------------------------------------------------------------------

import { buildDisclosurePayload, CLARIFICATION_STYLE_RULES, earlierRulesNote, renderCodeContract, type ContractInputFile, type FileFormat } from '@automate/core';
import type { Logger } from 'pino';
import type { BuiltRun, RunStrategy } from '../conversation/run-strategy';
import type { CodeVersionRepository } from '../db/repositories/code-version-repository';
import type { ExecutionRepository, ExecutionRow } from '../db/repositories/execution-repository';
import type { GenerationAttemptRepository } from '../db/repositories/generation-attempt-repository';
import type { TaskRow } from '../db/repositories/task-repository';
import type { UploadProfileRepository } from '../db/repositories/upload-profile-repository';
import type { UploadRepository, UploadRow } from '../db/repositories/upload-repository';
import type { DisclosureRunStrategy } from '../disclosure/disclosure-run-strategy';
import type { DisclosureService } from '../disclosure/disclosure-service';
import { SCRIPT_DEPENDENCY_SET } from '../execution/dependency-policy';
import type { EarlierRules } from './earlier-rules';
import type { FixtureService } from './fixture-service';
import { DEFAULT_BUDGET_LIMITS, GenerationBudget, type BudgetLimits } from './generation-budget';
import { GenerationLifecycle } from './generation-lifecycle';
import { GenerationRun, type GenerationRuns } from './generation-run';
import type { GenerationTools } from './generation-tools';
import { resolveGeneratedInputs, type ExecutionInputs } from '../execution/execution-inputs';

export interface CodeGenerationRunStrategyDependencies {
  readonly inner: DisclosureRunStrategy;
  readonly disclosure: DisclosureService;
  readonly uploads: UploadRepository;
  readonly inputs?: ExecutionInputs;
  readonly profiles: UploadProfileRepository;
  readonly executions: ExecutionRepository;
  readonly versions: CodeVersionRepository;
  readonly attempts: GenerationAttemptRepository;
  readonly fixtures: FixtureService;
  readonly runs: GenerationRuns;
  readonly tools: GenerationTools;
  readonly logger: Pick<Logger, 'info' | 'warn'>;
  readonly limits?: BudgetLimits;
  readonly platform?: NodeJS.Platform;
  /** The Python version last probed, if known; the contract names it when it can. */
  readonly pythonVersion?: () => string | null;
  /** FEAT-123: the rules the run this one came from broke. */
  readonly earlierRules: Pick<EarlierRules, 'brokenIn'>;
  /** FEAT-107: finalized runs hand off to verification (`generating → verifying`) rather than completing. */
  readonly handOffToVerification?: boolean;
}

/** The role, the tools, and the clarification rule, as the system prompt. */
export const GENERATION_SYSTEM_PROMPT = [
  'You are Auto-Mate\'s code generation agent. You turn a person\'s plain-English request about their file into a Python script, test it, and hand it back.',
  'You have exactly six tools: write_script, write_test, run_tests, finalize_script, request_library, and request_clarification. You cannot read files, run commands, or reach the network yourself; the application stores what you write and runs your tests for you against synthetic data.',
  'Follow the CODE CONTRACT in the request exactly.',
  CLARIFICATION_STYLE_RULES,
].join('\n');

/** Approved context plus the code contract, the fixtures, and the generation tools. */
export class CodeGenerationRunStrategy implements RunStrategy {
  constructor(private readonly deps: CodeGenerationRunStrategyDependencies) {}

  cancelBuild(executionId: number): void { this.deps.runs.cancel(executionId); }

  async buildRun(task: TaskRow, execution: ExecutionRow): Promise<BuiltRun> {
    const uploads = this.deps.uploads.listByTask(task.id);
    const resolved = this.deps.inputs?.resolve(execution.id) ?? resolveGeneratedInputs(uploads);
    // Verify before writing anything: a revoked or stale approval leaves no fixture behind.
    this.deps.disclosure.verifyForTransmission(task.id, 'context');
    const budget = new GenerationBudget({ executionId: execution.id, attempts: this.deps.attempts, executions: this.deps.executions, limits: this.deps.limits ?? DEFAULT_BUDGET_LIMITS });
    const run = new GenerationRun(execution.id, task.id, budget);
    this.deps.runs.open(run);
    try {
      await this.deps.fixtures.materializeFixtures(execution.id, resolved, run.signal);
      const contract = renderCodeContract({ platform: this.deps.platform ?? process.platform, pythonVersion: this.deps.pythonVersion?.() ?? null, dependencies: SCRIPT_DEPENDENCY_SET.map(({ name }) => name), inputFiles: resolved.map((input) => this.inputFile(input.upload, input.inputName)), attemptLimit: budget.limits.maxAttempts });
      const earlier = execution.retryOfExecutionId === null ? null : earlierRulesNote(this.deps.earlierRules.brokenIn(execution.retryOfExecutionId));
      const appText = [contract, ...(earlier ? [earlier] : []), ...(execution.guidance ? ['The person reviewed an earlier attempt that did not succeed and added guidance; it follows their original request above. Use it.'] : [])];
      const built = this.deps.inner.buildRun(task, execution, { appText, guidance: execution.guidance });
      const lifecycle = new GenerationLifecycle({ run, runs: this.deps.runs, versions: this.deps.versions, attempts: this.deps.attempts, logger: this.deps.logger, ...(this.deps.platform ? { platform: this.deps.platform } : {}), ...(this.deps.handOffToVerification ? { handOffToVerification: true } : {}) });
      return { ...built, systemPrompt: GENERATION_SYSTEM_PROMPT, customTools: [...built.customTools, ...this.deps.tools.all()], lifecycle };
    } catch (cause) {
      this.deps.runs.close(execution.id);
      throw cause;
    }
  }

  /** How the contract names one input: its stored filename and, for a workbook, its disclosed sheets in order. */
  private inputFile(upload: UploadRow, inputName: string): ContractInputFile {
    const format = upload.format as FileFormat;
    const source = format === 'xlsx' ? this.deps.profiles.getDisclosureSource(upload.id) : undefined;
    const sheets = source ? buildDisclosurePayload(source.upload, source.profiles).tables.flatMap(({ sheetName }) => (sheetName === null ? [] : [sheetName])) : [];
    return { filename: inputName, format, sheets };
  }
}
