// Composition of the FEAT-107 stack: the checker environment, the runtime
// probe, and the verification, intent, approval, run, and review services.
// The registry is supplied lazily because it is built from the generation
// strategy, and the retry comes from FEAT-106's generation service.
//
// Nothing composed here opens a provider session: FEAT-107 sends nothing to a
// model.

import { AutoMateError, ERROR_CODES, UPLOAD_LIMIT_DEFAULTS, isSavedCodeRun, type PythonRunner, type ReuseKind, type UnnumberedConversationEvent } from '@automate/core';
import type { Logger } from 'pino';
import type { AppPaths } from '../config/app-paths';
import { getArtifactConfig, getEvidenceConfig, type ArtifactConfig, type EvidenceConfig, type GenerationConfig, type VerificationConfig } from '../config/env';
import { ArtifactRepository } from '../db/repositories/artifact-repository';
import { ResultEvidenceRepository } from '../db/repositories/result-evidence-repository';
import { EvidenceService } from '../evidence/evidence-service';
import { TableMeasurer } from '../evidence/table-measurer';
import { ArtifactRegistrar } from '../artifacts/artifact-registrar';
import type { TaskSessionRegistry } from '../conversation/task-session-registry';
import type { DatabaseConnection } from '../db/client';
import { ApprovalRepository } from '../db/repositories/approval-repository';
import type { CodeVersionRepository } from '../db/repositories/code-version-repository';
import type { ExecutionRepository } from '../db/repositories/execution-repository';
import { ScriptRunRepository } from '../db/repositories/script-run-repository';
import { SyntheticFixtureRepository } from '../db/repositories/synthetic-fixture-repository';
import type { UploadProfileRepository } from '../db/repositories/upload-profile-repository';
import type { UploadRepository } from '../db/repositories/upload-repository';
import { VerificationRepository } from '../db/repositories/verification-repository';
import { ScriptRunService } from '../execution/script-run-service';
import { ExecutionInputs } from '../execution/execution-inputs';
import { ClarificationRepository } from '../db/repositories/clarification-repository';
import { TemplateRepository } from '../db/repositories/template-repository';
import { TemplateApprovalRepository } from '../db/repositories/template-approval-repository';
import { ApprovedStart } from '../reuse/approved-start';
import { SavedApprovals } from '../reuse/saved-approvals';
import { ExecutionReuseRepository } from '../db/repositories/execution-reuse-repository';
import { LibrarySetRepository } from '../db/repositories/library-set-repository';
import { RuntimeProvisioner } from '../execution/runtime-provisioner';
import { RuntimeEnvironmentRepository } from '../db/repositories/runtime-environment-repository';
import type { CodeWorkspace } from '../generation/code-workspace';
import type { FixtureService } from '../generation/fixture-service';
import type { GenerationService } from '../generation/generation-service';
import type { SafeguardCheck } from '../safeguard/index';
import { ApprovalService, type ApprovalServiceDependencies } from './approval-service';
import { ExecutionStateWriter } from './execution-state-writer';
import { ReviewService, type ReviewServiceDependencies } from './review-service';
import { RunIntentService } from './run-intent-service';
import { UvRuntimeProbe } from './runtime-probe';
import { VerificationService } from './verification-service';
import { VerifyEnvironment } from './verify-env';

export interface VerificationStackDependencies {
  readonly connection: DatabaseConnection;
  readonly paths: AppPaths;
  readonly logger: Logger;
  readonly config: VerificationConfig;
  readonly generationConfig: Pick<GenerationConfig, 'testRunTimeoutMs' | 'uvSyncTimeoutMs'>;
  /** Must already check generated code before running it: `SafeguardedPythonRunner` in production. */
  readonly runner: PythonRunner;
  /** The checker behind the recorded `safeguard` check. */
  readonly safeguard: SafeguardCheck;
  readonly provisioner?: RuntimeProvisioner;
  readonly executions: ExecutionRepository;
  readonly versions: CodeVersionRepository;
  readonly uploads: UploadRepository;
  readonly profiles: UploadProfileRepository;
  readonly workspace: Pick<CodeWorkspace, 'project'>;
  readonly fixtureService: Pick<FixtureService, 'rebuild'>;
  readonly generation: Pick<GenerationService, 'retry'>;
  /** Told about every accepted result (FEAT-116). */
  readonly onAccepted?: (executionId: number) => void;
  /** FEAT-125: keeps the app an accepted run made. */
  readonly acceptApp?: ReviewServiceDependencies['acceptApp'];
  readonly registry: () => TaskSessionRegistry;
  /** FEAT-109 limits; defaults when absent. */
  readonly artifactConfig?: ArtifactConfig;
  /** FEAT-104's workbook inflation budget, reused by the formula scan and the measurer. */
  readonly maxInflatedBytes?: number;
  /** FEAT-104's sheet limit, reused by the measurer. */
  readonly maxSheets?: number;
  /** FEAT-117 limits; defaults when absent. */
  readonly evidenceConfig?: EvidenceConfig;
}

/** After a person approves a run of saved code, that approval also covers the revision it came from. */
export function savedRunApproval(reuse: Pick<ExecutionReuseRepository, 'getByExecution'>, templates: Pick<TemplateRepository, 'getRevision'>, saved: SavedApprovals): NonNullable<ApprovalServiceDependencies['rememberSaved']> {
  return (tx, executionId, version, runtimeFingerprint) => {
    const from = reuse.getByExecution(executionId);
    const revision = from && isSavedCodeRun(from.kind as ReuseKind) && from.templateRevisionId !== null ? templates.getRevision(from.templateRevisionId) : undefined;
    if (revision) saved.remember(tx, revision, version, runtimeFingerprint);
  };
}

/**
 * Build the verification stack.
 * @returns The services the routes use, the repositories the registry's restart hook tidies, and the hand-off entry point.
 */
export function createVerificationStack(deps: VerificationStackDependencies) {
  const { connection, paths, logger, config } = deps;
  const verifications = new VerificationRepository(connection);
  const approvals = new ApprovalRepository(connection);
  const scriptRuns = new ScriptRunRepository(connection);
  const artifacts = new ArtifactRepository(connection);
  const reuse = new ExecutionReuseRepository(connection);
  const inputs = new ExecutionInputs(deps.executions, reuse, deps.uploads);
  const artifactConfig = deps.artifactConfig ?? getArtifactConfig({});
  const registrar = new ArtifactRegistrar({ paths, artifacts, logger, maxArtifactsPerRun: artifactConfig.maxArtifactsPerRun, scan: { formulaScanRows: artifactConfig.formulaScanRows, maxInflatedBytes: deps.maxInflatedBytes ?? UPLOAD_LIMIT_DEFAULTS.maxInflatedBytes } });
  const evidenceConfig = deps.evidenceConfig ?? getEvidenceConfig({});
  const measurer = new TableMeasurer({ root: paths.root, limits: { maxRows: evidenceConfig.maxEvidenceRows, timeoutMs: evidenceConfig.evidenceTimeoutMs, maxSheets: deps.maxSheets ?? UPLOAD_LIMIT_DEFAULTS.maxSheets, maxInflatedBytes: deps.maxInflatedBytes ?? UPLOAD_LIMIT_DEFAULTS.maxInflatedBytes } });
  const evidence = new EvidenceService({ inputs, profiles: deps.profiles, artifacts, evidence: new ResultEvidenceRepository(connection), measurer, logger });
  const publish = (executionId: number, event: UnnumberedConversationEvent) => deps.registry().publish(executionId, event);
  const track = (executionId: number, job: Parameters<TaskSessionRegistry['track']>[1]) => deps.registry().track(executionId, job);
  const state = new ExecutionStateWriter(deps.executions, publish);
  const provisioner = deps.provisioner ?? new RuntimeProvisioner({ scriptEnvDir: paths.envDir, verifyEnvDir: paths.verifyEnvDir, environments: new RuntimeEnvironmentRepository(connection) });
  const verifyEnv = new VerifyEnvironment({ verifyEnvDir: paths.verifyEnvDir, provisioner });
  const probe = new UvRuntimeProbe({ runner: deps.runner, workingDir: paths.verifyEnvDir, checkerVersions: async (signal) => { await verifyEnv.ensureVerifyEnvironment(signal); return verifyEnv.probeCheckerVersions(signal); } });
  const checkers = { ensureVerifyEnvironment: (signal: AbortSignal) => verifyEnv.ensureVerifyEnvironment(signal), runTool: verifyEnv.runTool.bind(verifyEnv), bandit: { configPath: verifyEnv.banditConfigPath, iniPath: verifyEnv.banditIniPath } };
  const pass = { integrity: { project: (id: number) => deps.workspace.project(id), fixtures: deps.fixtureService }, safeguard: { safeguard: deps.safeguard, logger }, checkers, runner: deps.runner, limits: { lintTimeoutMs: config.lintTimeoutMs, securityTimeoutMs: config.securityTimeoutMs, testRunTimeoutMs: deps.generationConfig.testRunTimeoutMs } };
  const verification = new VerificationService({ executions: deps.executions, versions: deps.versions, verifications, fixtures: new SyntheticFixtureRepository(connection), uploads: deps.uploads, inputs, reuse, profiles: deps.profiles, probe, pass, paths, state, publish, track, logger, timeoutMs: config.verificationTimeoutMs });
  const templates = new TemplateRepository(connection);
  const savedApprovals = new SavedApprovals({ approvals: new TemplateApprovalRepository(connection), templates });
  const intents = new RunIntentService({ librarySets: new LibrarySetRepository(connection), executions: deps.executions, versions: deps.versions, verifications, uploads: deps.uploads, inputResolver: inputs, reuse, profiles: deps.profiles, clarifications: new ClarificationRepository(connection), templates });
  const runs = new ScriptRunService({ executions: deps.executions, versions: deps.versions, uploads: deps.uploads, inputs, scriptRuns, runner: deps.runner, probe, provisioner, project: (id) => deps.workspace.project(id), paths, state, publish, track, logger, timeoutMs: config.scriptRunTimeoutMs, maxOutputBytes: config.maxRunOutputBytes, registrar, artifacts, evidence });
  const approval = new ApprovalService({ executions: deps.executions, approvals, intents, probe, state, publish, assertCapacity: () => deps.registry().assertCapacity(), onApproved: (id) => { runs.start(id); }, reverify: (id) => { verification.start(id); }, rememberSaved: savedRunApproval(reuse, templates, savedApprovals), logger });
  const approvedStart = new ApprovedStart({ executions: deps.executions, reuse, versions: deps.versions, approvals, saved: savedApprovals, probe, scriptRuns: runs, publish, logger });
  const review = new ReviewService({ executions: deps.executions, reuse, state, publish, retry: (id, feedback) => deps.generation.retry(id, feedback, 'feedback'), logger, maxFeedbackChars: config.maxReviewFeedbackChars, ...(deps.onAccepted ? { onAccepted: deps.onAccepted } : {}), ...(deps.acceptApp ? { acceptApp: deps.acceptApp } : {}) });
  return {
    verification, intents, approval, approvals, savedApprovals, approvedStart, runs, review, verifications, scriptRuns, artifacts,
    /** The registry's hand-off: a finalized generation starts its verification pass. */
    onHandOff: (executionId: number) => {
      try { verification.start(executionId); }
      catch (cause) {
        // Never leave a handed-off run in `verifying` with nothing running.
        const error = cause instanceof AutoMateError ? { code: cause.code, message: cause.message } : { code: ERROR_CODES.INTERNAL_ERROR, message: 'The code could not be checked. Try again.' };
        logger.warn({ executionId, code: error.code }, 'verification could not start after generation');
        state.settle(executionId, 'failed', error, true);
      }
    },
    /** The registry's restart/drain hook: settle any pass or run still marked running. */
    onInterrupted: (executionId: number) => { verifications.abortRunning(executionId); scriptRuns.abortRunning(executionId); },
  };
}
export type VerificationStack = ReturnType<typeof createVerificationStack>;
