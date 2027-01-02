import { existsSync } from 'node:fs';
import { createApp } from './app';
import { getAppPaths, ensureAppDirectories } from './config/app-paths';
import { getArtifactConfig, getEvidenceConfig, getGenerationConfig, getIngestionConfig, getServerConfig, getVerificationConfig, getRuntimeConfig } from './config/env';
import { ArtifactService } from './artifacts/artifact-service';
import { ArtifactSweeper } from './artifacts/artifact-sweeper';
import { openDatabase } from './db/client';
import { migrateDatabase } from './db/migrate';
import { AppMetaRepository } from './db/repositories/app-meta-repository';
import { createLogger } from './logging/logger';
import { assertPreflight, runDoctor } from './preflight/doctor';
import { createAgentProvider, createAgentServices, observeProvider } from './agent/index';
import { getInstallationId } from './config/installation-id';
import { SetupService } from './setup/setup-service';
import { ConversationEventRepository } from './db/repositories/conversation-event-repository';
import { ExecutionRepository } from './db/repositories/execution-repository';
import { TaskRepository } from './db/repositories/task-repository';
import { HistoryRepository } from './db/repositories/history-repository';
import { HomeRepository } from './db/repositories/home-repository';
import { RetentionSweeper, TaskDeletionService } from './history/index';
import { TaskSessionRegistry } from './conversation/index';
import { attachExecutionSocket } from './ws/index';
import { UploadProfileRepository } from './db/repositories/upload-profile-repository';
import { UploadRepository } from './db/repositories/upload-repository';
import { DisclosureConsentRepository } from './db/repositories/disclosure-consent-repository';
import { DisclosureTransmissionRepository } from './db/repositories/disclosure-transmission-repository';
import { ClarificationRepository } from './db/repositories/clarification-repository';
import { ClarificationService, DisclosureRunStrategy, DisclosureService, PreflightService, createClarificationTool } from './disclosure/index';
import { createGenerationStack } from './generation/index';
import { MAX_CAPTURE_BYTES, UvPythonRunner, ProcessRunner, RuntimeProvisioner } from './execution/index';
import { RuntimeEnvironmentRepository } from './db/repositories/runtime-environment-repository';
import { TemplateRepository } from './db/repositories/template-repository';
import { ExecutionReuseRepository } from './db/repositories/execution-reuse-repository';
import { SaveService, TemplateEditService, CompatibilityService, ReuseRunService, RepairService } from './reuse/index';
import { AllowedLibraryRepository } from './db/repositories/allowed-library-repository';
import { LibraryService, LibraryUpkeep, OsvClient, PypiClient, prepareSavedLibraries } from './libraries/index';
import { LibrarySetRepository } from './db/repositories/library-set-repository';
import { RememberingSafeguard, SafeguardChecker, SafeguardedPythonRunner } from './safeguard/index';
import { CodeVersionRepository } from './db/repositories/code-version-repository';
import { createMiniAppStack } from './mini-apps/index';
import { createVerificationStack } from './verification/index';
import {
  ProfileService,
  StagedUploadSweeper,
  UploadFileStore,
  UploadService,
  UploadTableService,
} from './ingestion/index';

const config = getServerConfig();
const ingestionLimits = getIngestionConfig();
const generationConfig = getGenerationConfig();
const verificationConfig = getVerificationConfig();
const runtimeConfig = getRuntimeConfig();
const artifactConfig = getArtifactConfig();
const evidenceConfig = getEvidenceConfig();
const logger = createLogger(config.logLevel);

/** Start the local preview. @returns Resolves once listening; opens storage and a loopback listener after preflight. */
async function start(): Promise<void> {
  const report = runDoctor();
  for (const check of report.checks.filter(
    (item) => !item.ok && item.severity === 'warning',
  ))
    logger.warn(
      { prerequisite: check.name },
      `${check.message} ${check.hint ?? ''}`,
    );
  assertPreflight(report);
  logger.info({ checks: report.checks.length }, 'preflight complete');
  const paths = getAppPaths();
  ensureAppDirectories(paths);
  logger.info({ dataRoot: paths.root }, 'application data root resolved');
  const connection = openDatabase(paths);
  try {
    migrateDatabase(connection);
    logger.info('database migrations applied');
    const meta = new AppMetaRepository(connection);
    const executions = new ExecutionRepository(connection);
    const events = new ConversationEventRepository(connection);
    const tasks = new TaskRepository(connection);
    const agent = createAgentServices({ paths, logger, getInstallationId: () => getInstallationId(meta), onWorks: (provider) => setup.confirmProvider(provider) });
    const { configStore } = agent;
    const setup = new SetupService({ meta, configStore, connection: agent.connection, tasks, executions, logger });
    await agent.selection.adoptStartingChoice();
    if (existsSync(paths.piAuthFile)) await agent.protectSavedSignIn();
    const fileStore = new UploadFileStore(paths);
    // Removes `artifacts/<taskId>/` left by an interrupted deletion; TaskDeletionService owns the normal path.
    const artifactSweeper = new ArtifactSweeper({ paths, taskExists: (taskId) => Boolean(tasks.getById(taskId)), logger });
    const history = new HistoryRepository(connection);
    const provider = observeProvider(createAgentProvider({ paths, logger }), agent.readiness);
    const uploadRows = new UploadRepository(connection);
    const uploadProfiles = new UploadProfileRepository(connection);
    const consents = new DisclosureConsentRepository(connection);
    const transmissions = new DisclosureTransmissionRepository(connection);
    const clarifications = new ClarificationRepository(connection);
    const disclosure = new DisclosureService({ uploads: uploadRows, profiles: uploadProfiles, consents, configStore, maxPreflightDecisions: config.maxPreflightDecisions });
    const preflight = new PreflightService(uploadProfiles, clarifications, config.maxPreflightDecisions);
    const registryRef: { current?: TaskSessionRegistry } = {};
    const clarificationService = new ClarificationService({
      clarifications,
      executions,
      events,
      maxAgentClarifications: config.maxAgentClarifications ?? 3,
      maxWaitingExecutions: config.maxWaitingExecutions ?? 5,
      waitingCount: () => registryRef.current?.waitingCount() ?? 0,
      publish: (executionId, event) => registryRef.current?.publish(executionId, event),
      logger,
    });
    const inner = new DisclosureRunStrategy({
      disclosure,
      transmissions,
      uploads: uploadRows,
      clarifications,
      executions,
      clarificationTool: createClarificationTool(clarificationService),
      maxDiagnosticBytes: config.maxDiagnosticBytes,
      publish: (executionId, event) => registryRef.current?.publish(executionId, event),
    });
    const environments = new RuntimeEnvironmentRepository(connection);
    environments.failInterrupted();
    const processes = new ProcessRunner({ maxCaptureBytes: Math.max(MAX_CAPTURE_BYTES, verificationConfig.maxRunOutputBytes * 2), logger });
    const librarySets = new LibrarySetRepository(connection);
    const provisioner = new RuntimeProvisioner({ scriptEnvDir: paths.envDir, verifyEnvDir: paths.verifyEnvDir, environments, libraries: { envsDir: paths.envsDir, sets: librarySets }, processes, prepareTimeoutMs: runtimeConfig.prepareTimeoutMs, pythonInstallTimeoutMs: runtimeConfig.pythonInstallTimeoutMs });
    const osv = new OsvClient();
    const libraries = new LibraryService({ envsDir: paths.envsDir, sets: librarySets, provisioner, pypi: new PypiClient(), osv, logger, processes });
    // FEAT-118: generated code is read before it starts. Only this wrapper reaches the stacks below.
    const safeguard = new RememberingSafeguard(new SafeguardChecker({ envDir: paths.envDir, processes, dataFolders: [paths.root] }), new CodeVersionRepository(connection));
    const runner = new SafeguardedPythonRunner(new UvPythonRunner({ envDir: paths.envDir, provisioner, processes, memoryLimitBytes: runtimeConfig.memoryLimitBytes, maxOutputFileBytes: runtimeConfig.maxOutputFileBytes, maxOutputTotalBytes: runtimeConfig.maxOutputTotalBytes, maxOutputFiles: runtimeConfig.maxOutputFiles, outputWatchIntervalMs: runtimeConfig.outputWatchIntervalMs }), safeguard, logger);
    const probed: { pythonVersion: string | null } = { pythonVersion: null };
    const generation = createGenerationStack({
      connection, paths, logger, config: generationConfig, runner, safeguard, libraries, questions: clarificationService, disclosure, inner, preflight, tasks, executions,
      uploads: uploadRows, profiles: uploadProfiles, transmissions,
      publish: (executionId, event) => registryRef.current?.publish(executionId, event),
      registry: () => registryRef.current!,
      pythonVersion: () => probed.pythonVersion,
      handOffToVerification: true,
    });
    // FEAT-125: a run without files can also make an app; one with files goes to code generation.
    const miniApps = createMiniAppStack({
      connection, withFiles: generation.strategy, disclosure: inner, uploads: uploadRows, tasks, executions, logger,
      publish: (executionId, event) => registryRef.current?.publish(executionId, event),
      registry: () => registryRef.current!,
      limits: { maxAttempts: generationConfig.maxAttempts, timeoutMs: generationConfig.timeoutMs, maxCostUsd: generationConfig.maxCostUsd },
    });
    // FEAT-107: verification, the approval gate, the real run, and the review. No provider session is opened here.
    const verification = createVerificationStack({
      connection, paths, logger, config: verificationConfig, generationConfig, runner, safeguard, provisioner, executions,
      versions: generation.versions, uploads: uploadRows, profiles: uploadProfiles,
      workspace: generation.workspace, fixtureService: generation.fixtureService, generation: generation.service,
      registry: () => registryRef.current!,
      onAccepted: (executionId) => setup.onAccepted(executionId),
      acceptApp: (executionId, name) => miniApps.service.accept(executionId, name),
      artifactConfig, evidenceConfig, maxInflatedBytes: ingestionLimits.maxInflatedBytes, maxSheets: ingestionLimits.maxSheets,
    });
    // FEAT-109: the read model behind the artifact routes. No provider session is opened here either.
    const artifactService = new ArtifactService({ paths, artifacts: verification.artifacts, scriptRuns: verification.scriptRuns, executions, tasks, config: artifactConfig, maxInflatedBytes: ingestionLimits.maxInflatedBytes });
    const strategy = miniApps.strategy;
    const registry = new TaskSessionRegistry({
      provider,
      executions,
      events,
      strategy,
      paths,
      logger,
      maxConcurrentExecutions: config.maxConcurrentExecutions,
      clarifications: clarificationService,
      onInterrupted: (executionId) => { generation.attempts.abortRunning(executionId); verification.onInterrupted(executionId); },
      onHandOff: (row) => { if (row.status === 'verifying') verification.onHandOff(row.id); },
      model: () => {
        const saved = configStore.require();
        return {
          provider: saved.provider,
          id: saved.model,
          ...(saved.thinking ? { thinking: saved.thinking } : {}),
        };
      },
      auth: () => configStore.require().auth,
    });
    registryRef.current = registry;
    registry.reconcileOnStartup();
    const deletion = new TaskDeletionService({ paths, tasks, executions, registry, logger });
    const uploads = new UploadService({
      uploads: uploadRows,
      profiles: uploadProfiles,
      store: fileStore,
      profiler: new ProfileService({ uploads: uploadRows, profiles: uploadProfiles, store: fileStore, limits: ingestionLimits, logger }),
      limits: ingestionLimits,
      logger,
    });
    const templates = new TemplateRepository(connection);
    const reuse = new ExecutionReuseRepository(connection);
    const compatibility = new CompatibilityService({ templates, reuse, executions, uploads: uploadRows, profiles: uploadProfiles, runtime: environments, librarySets, saved: verification.savedApprovals, logger });
    const save = new SaveService({ connection, executions, tasks, versions: generation.versions, approvals: verification.approvals, verifications: verification.verifications, profiles: uploadProfiles, clarifications, events, templates, reuse, inputs: generation.inputs, saved: verification.savedApprovals, logger });
    const edit = new TemplateEditService({ connection, templates, saved: verification.savedApprovals, logger });
    const runs = new ReuseRunService({ connection, tasks, executions, templates, reuse, versions: generation.versions, uploads, inputs: generation.inputs, fixtures: generation.fixtureService, workspace: generation.workspace, verification: verification.verification, saved: verification.savedApprovals, prepareLibraries: prepareSavedLibraries({ sets: librarySets, provisioner, publish: (executionId, event) => registry.publish(executionId, event) }), approvedStart: verification.approvedStart, compatibility, registry, logger });
    const repairs = new RepairService({ connection, tasks, executions, templates, reuse, uploads: uploadRows, profiles: uploadProfiles, uploadService: uploads, disclosure, consents, preflight, compatibility, registry, logger });
    const sweeper = new StagedUploadSweeper({
      uploads: uploadRows,
      tasks,
      store: fileStore,
      ttlHours: ingestionLimits.stagedUploadTtlHours,
      logger,
    });
    // Orphan cleanup runs before the listener binds, alongside reconciliation, then hourly.
    await sweeper.sweep();
    sweeper.start();
    // FEAT-109: artifact directories whose task is gone. No age-based purge exists.
    await artifactSweeper.sweepOrphanArtifactDirectories();
    const retention = new RetentionSweeper({ paths, history, consents, ttlHours: ingestionLimits.stagedUploadTtlHours, logger });
    await retention.sweep();
    retention.start();
    // FEAT-123: a daily lookup for saved tasks, and environments unused for 30 days. Nothing waits for it.
    const libraryUpkeep = new LibraryUpkeep({ envsDir: paths.envsDir, sets: librarySets, osv, busy: () => executions.listActive().length > 0, logger });
    libraryUpkeep.start();
    const app = createApp({
      logger,
      dataRoot: paths.root,
      version: '0.1.0',
      paths,
      getSchemaVersion: () => meta.getSchemaVersion(),
      agent: { services: agent },
      setup: { setup },
      conversation: { tasks, executions, events, registry, disclosure, preflight, consents },
      serverConfig: config,
      ingestion: { uploads, tables: { service: new UploadTableService({ uploads: uploadRows, store: fileStore, limits: { maxTableScanRows: artifactConfig.maxTableScanRows, maxInflatedBytes: ingestionLimits.maxInflatedBytes } }), maxPageRows: artifactConfig.maxTablePageRows } },
      disclosure: { service: disclosure, transmissions, consents, clarifications, clarificationService },
      generation: { service: generation.service },
      verification: { verification: verification.verification, intents: verification.intents, approval: verification.approval, runs: verification.runs, review: verification.review, assertCapacity: () => registry.assertCapacity() },
      runtime: { provisioner },
      libraries: { allowed: new AllowedLibraryRepository(connection), sets: librarySets },
      artifacts: { artifacts: artifactService, root: paths.root, config, maxTablePageRows: artifactConfig.maxTablePageRows },
      history: { history, tasks, deletion, config },
      miniApps: { service: miniApps.service, changes: miniApps.changes },
      home: { history, home: new HomeRepository(connection) },
      templates: { templates, reuse, history, executions, save, edit, compatibility, runs, repairs },
    });
    const server = app.listen(config.port, config.host, () =>
      logger.info(
        { url: `http://${config.host}:${config.port}` },
        'server listening',
      ),
    );
    if (runtimeConfig.prepareOnStartup) for (const kind of ['script', 'verify'] as const) {
      void provisioner.ensureRuntime(kind, new AbortController().signal).then(({ row, prepared }) => {
        if (kind === 'script') probed.pythonVersion = row.pythonVersion;
        logger.info({ kind, pythonVersion: row.pythonVersion, packageCount: JSON.parse(row.packageJson ?? '[]').length, prepared }, 'python runtime ready');
      }, (cause: unknown) => logger.warn({ kind, code: (cause as { code?: string }).code }, 'background Python preparation failed'));
    }
    const detachSockets = attachExecutionSocket(server, {
      executions,
      events,
      registry,
      config,
      logger,
    });
    const shutdown = () => {
      sweeper.stop();
      retention.stop();
      libraryUpkeep.stop();
      // Each session waits for Pi to save a renewed sign-in before it closes.
      void Promise.all([registry.drain(5_000), agent.signIns.close()]).finally(() => {
        detachSockets();
        server.close(() => {
          connection.close();
          process.exitCode = 0;
        });
      });
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  } catch (cause) {
    connection.close();
    throw cause;
  }
}

start().catch((cause: unknown) => {
  logger.error({ err: cause }, 'startup failed');
  process.exitCode = 1;
});
