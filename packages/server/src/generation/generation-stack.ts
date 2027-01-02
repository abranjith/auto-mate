// Composition of the FEAT-106 generation stack. The registry is supplied
// lazily because it is built from the strategy this function returns.

import type { PythonRunner, UnnumberedConversationEvent } from '@automate/core';
import type { Logger } from 'pino';
import type { AppPaths } from '../config/app-paths';
import type { GenerationConfig } from '../config/env';
import type { TaskSessionRegistry } from '../conversation/task-session-registry';
import type { DatabaseConnection } from '../db/client';
import { CodeVersionRepository } from '../db/repositories/code-version-repository';
import type { DisclosureTransmissionRepository } from '../db/repositories/disclosure-transmission-repository';
import type { ExecutionRepository } from '../db/repositories/execution-repository';
import { GenerationAttemptRepository } from '../db/repositories/generation-attempt-repository';
import { SyntheticFixtureRepository } from '../db/repositories/synthetic-fixture-repository';
import type { TaskRepository } from '../db/repositories/task-repository';
import type { UploadProfileRepository } from '../db/repositories/upload-profile-repository';
import type { UploadRepository } from '../db/repositories/upload-repository';
import type { DisclosureRunStrategy } from '../disclosure/disclosure-run-strategy';
import type { DisclosureService } from '../disclosure/disclosure-service';
import type { PreflightService } from '../disclosure/preflight-service';
import type { SafeguardCheck } from '../safeguard/index';
import { CodeGenerationRunStrategy } from './code-generation-run-strategy';
import { CodeWorkspace } from './code-workspace';
import { DraftCheck } from './draft-check';
import { FixtureService } from './fixture-service';
import { GenerationRuns } from './generation-run';
import { GenerationService } from './generation-service';
import { GenerationTools } from './generation-tools';
import { ExecutionInputs } from '../execution/execution-inputs';
import { ConversationEventRepository } from '../db/repositories/conversation-event-repository';
import { VerificationRepository } from '../db/repositories/verification-repository';
import { EarlierRules } from './earlier-rules';
import { LibraryRequests } from './library-requests';
import { AllowedLibraryRepository } from '../db/repositories/allowed-library-repository';
import { ClarificationRepository } from '../db/repositories/clarification-repository';
import { LibrarySetRepository } from '../db/repositories/library-set-repository';
import type { ClarificationService } from '../disclosure/clarification-service';
import type { LibraryService } from '../libraries/index';
import { ExecutionReuseRepository } from '../db/repositories/execution-reuse-repository';

export interface GenerationStackDependencies {
  readonly connection: DatabaseConnection;
  readonly paths: AppPaths;
  readonly logger: Logger;
  readonly config: GenerationConfig;
  readonly runner: PythonRunner;
  /** FEAT-123: reads the draft as the AI writes it. The runner reads everything again before it starts. */
  readonly safeguard: SafeguardCheck;
  /** FEAT-123: checks and installs the libraries the AI asks for. */
  readonly libraries: Pick<LibraryService, 'check' | 'install'>;
  readonly questions: Pick<ClarificationService, 'askAboutLibraries'>;
  readonly disclosure: DisclosureService;
  readonly inner: DisclosureRunStrategy;
  readonly preflight: PreflightService;
  readonly tasks: TaskRepository;
  readonly executions: ExecutionRepository;
  readonly uploads: UploadRepository;
  readonly profiles: UploadProfileRepository;
  readonly transmissions: DisclosureTransmissionRepository;
  readonly publish: (executionId: number, event: UnnumberedConversationEvent) => void;
  readonly registry: () => TaskSessionRegistry;
  readonly pythonVersion?: () => string | null;
  /** FEAT-107: finalized runs hand off to verification. */
  readonly handOffToVerification?: boolean;
}

/**
 * Build the generation strategy, its tools, and the read-model service.
 *
 * @returns The strategy to hand the session registry, the service the routes use, and the attempts repository the registry's restart hook tidies.
 */
export function createGenerationStack(deps: GenerationStackDependencies) {
  const { connection, logger, config } = deps;
  const versions = new CodeVersionRepository(connection);
  const attempts = new GenerationAttemptRepository(connection);
  const fixtures = new SyntheticFixtureRepository(connection);
  const inputs = new ExecutionInputs(deps.executions, new ExecutionReuseRepository(connection), deps.uploads);
  const runs = new GenerationRuns();
  const workspace = new CodeWorkspace({ versions, attempts, paths: deps.paths, logger, maxScriptBytes: config.maxScriptBytes });
  const fixtureService = new FixtureService({ uploads: deps.uploads, profiles: deps.profiles, fixtures, paths: deps.paths, logger, rowCount: config.fixtureRowCount });
  const drafts = new DraftCheck({ versions, safeguard: deps.safeguard, runner: deps.runner, runs, logger });
  const libraries = new LibraryRequests({ libraries: deps.libraries, sets: new LibrarySetRepository(connection), allowed: new AllowedLibraryRepository(connection), questions: deps.questions, clarifications: new ClarificationRepository(connection), versions, workspace, runs, publish: deps.publish, logger });
  const tools = new GenerationTools({ libraries, workspace, versions, drafts, attempts, executions: deps.executions, runs, runner: deps.runner, consent: deps.disclosure, diagnostics: deps.inner, transmissions: deps.transmissions, fixturesDir: (id) => fixtureService.fixturesDir(id), publish: deps.publish, logger, uploads: deps.uploads, profiles: deps.profiles, testRunTimeoutMs: config.testRunTimeoutMs, maxScriptBytes: config.maxScriptBytes });
  const strategy = new CodeGenerationRunStrategy({ inner: deps.inner, disclosure: deps.disclosure, uploads: deps.uploads, inputs, profiles: deps.profiles, executions: deps.executions, versions, attempts, fixtures: fixtureService, runs, tools, logger, earlierRules: new EarlierRules({ events: new ConversationEventRepository(connection), verifications: new VerificationRepository(connection) }), limits: { maxAttempts: config.maxAttempts, timeoutMs: config.timeoutMs, maxCostUsd: config.maxCostUsd }, ...(deps.pythonVersion ? { pythonVersion: deps.pythonVersion } : {}), ...(deps.handOffToVerification ? { handOffToVerification: true } : {}) });
  const registry = { assertCapacity: () => deps.registry().assertCapacity(), start: (...args: Parameters<TaskSessionRegistry['start']>) => deps.registry().start(...args) };
  const service = new GenerationService({ tasks: deps.tasks, executions: deps.executions, versions, attempts, fixtures, fixtureService, transmissions: deps.transmissions, uploads: deps.uploads, disclosure: deps.disclosure, preflight: deps.preflight, reuse: new ExecutionReuseRepository(connection), registry, logger, limits: { maxAttempts: config.maxAttempts, timeoutMs: config.timeoutMs } });
  return { strategy, service, runs, attempts, versions, workspace, fixtureService, inputs };
}
export type GenerationStack = ReturnType<typeof createGenerationStack>;
