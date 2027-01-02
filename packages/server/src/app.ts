import express, { type Express } from 'express';
import { AutoMateError, ERROR_CODES } from '@automate/core';
import type { Logger } from 'pino';
import { correlationId } from './middleware/correlation-id';
import { errorHandler } from './middleware/error-handler';
import { healthRoute } from './routes/health-route';
import { agentRoute, type AgentRouteDependencies } from './routes/agent-route';
import type { AgentServices } from './agent/index';
import { setupRoute, type SetupRouteDependencies } from './routes/setup-route';
import { signInRoute } from './routes/sign-in-route';
import type { AppPaths } from './config/app-paths';
import type { ServerConfig } from './config/env';
import { taskRoute, type TaskRouteDependencies } from './routes/task-route';
import {
  executionRoute,
  type ExecutionRouteDependencies,
} from './routes/execution-route';
import { originGuard } from './middleware/origin-guard';
import { uploadRoute, type UploadRouteDependencies } from './routes/upload-route';
import type { UploadService } from './ingestion/index';
import { disclosureRoute } from './routes/disclosure-route';
import { clarificationRoute } from './routes/clarification-route';
import type { DisclosureService } from './disclosure/disclosure-service';
import type { ClarificationService } from './disclosure/clarification-service';
import type { DisclosureTransmissionRepository } from './db/repositories/disclosure-transmission-repository';
import type { ClarificationRepository } from './db/repositories/clarification-repository';
import { generationRoute } from './routes/generation-route';
import type { GenerationService } from './generation/index';
import { verificationRoute, type VerificationRouteDependencies } from './routes/verification-route';
import type { LibrarySetRepository } from './db/repositories/library-set-repository';
import { libraryRoute, type LibraryRouteDependencies } from './routes/library-route';
import { runtimeRoute, type RuntimeRouteDependencies } from './routes/runtime-route';
import { artifactRoute, type ArtifactRouteDependencies } from './routes/artifact-route';
import { historyRoute, type HistoryRouteDependencies } from './routes/history-route';
import { homeRoute, type HomeRouteDependencies } from './routes/home-route';
import { templateRoute, type TemplateRouteDependencies } from './routes/template-route';
import { miniAppRoute, type MiniAppRouteDependencies } from './routes/mini-app-route';
import { apiHeaders } from './middleware/api-headers';

export interface AppDependencies {
  logger: Logger;
  dataRoot: string;
  version: string;
  getSchemaVersion(): string;
  /** Resolved application paths; the agent routes read every pinned Pi location from these. */
  paths: AppPaths;
  /** Signing in, checking, and choosing the AI service (FEAT-102, FEAT-116). */
  agent?: { readonly services: AgentServices } & Pick<AgentRouteDependencies, 'runSmoke'>;
  /** The guided first run (FEAT-116). */
  setup?: SetupRouteDependencies;
  conversation?: Pick<
    TaskRouteDependencies,
    'tasks' | 'executions' | 'registry' | 'disclosure' | 'preflight' | 'consents'
  > &
    Pick<ExecutionRouteDependencies, 'events'>;
  serverConfig?: ServerConfig;
  /** File ingestion (FEAT-104); mounted with the conversation routes. */
  ingestion?: { uploads: UploadService } & Pick<UploadRouteDependencies, 'tables'>;
  disclosure?: { service: DisclosureService; transmissions: DisclosureTransmissionRepository; consents: import('./db/repositories/disclosure-consent-repository').DisclosureConsentRepository; clarifications: ClarificationRepository; clarificationService: ClarificationService };
  /** Code versions, attempts, fixtures, and guidance retries (FEAT-106); mounted with the conversation routes. */
  generation?: { service: GenerationService };
  /** Verification, the approval gate, the real run, and the review (FEAT-107); mounted with the conversation routes. */
  verification?: Omit<VerificationRouteDependencies, 'config'>;
  runtime?: Omit<RuntimeRouteDependencies, 'config'>;
  /** Settings: the libraries a person allowed (FEAT-123), and what the checks found about a library in question. */
  libraries?: Omit<LibraryRouteDependencies, 'config'> & { readonly sets: LibrarySetRepository };
  /** Run outputs: lists, previews, bytes, and archives (FEAT-109). Read-only GETs, mounted on their own. */
  artifacts?: Omit<ArtifactRouteDependencies, 'logger'>;
  history?: Omit<HistoryRouteDependencies, 'logger'>;
  /** The home page's one read (FEAT-119). */
  home?: Omit<HomeRouteDependencies, 'logger'>;
  templates?: Omit<TemplateRouteDependencies, 'config'>;
  /** Mini apps (FEAT-125). */
  miniApps?: Pick<MiniAppRouteDependencies, 'service' | 'changes'>;
  configureRoutes?: (app: Express) => void;
}

/** Create the HTTP application. @param deps Logger, metadata probe, application paths, and public settings. @returns An Express instance without a network listener. */
export function createApp(deps: AppDependencies): Express {
  const app = express();
  app.use(apiHeaders);
  app.use(correlationId(deps.logger));
  app.use(express.json({ limit: '1mb' }));
  app.use(healthRoute(deps));
  if (deps.serverConfig) {
    const guard = originGuard(deps.serverConfig);
    app.use((request, response, next) =>
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)
        ? guard(request, response, next)
        : next(),
    );
    if (deps.runtime) app.use(runtimeRoute({ ...deps.runtime, config: deps.serverConfig }));
    if (deps.libraries) app.use(libraryRoute({ allowed: deps.libraries.allowed, config: deps.serverConfig }));
  }
  if (deps.agent) {
    app.use(agentRoute({ ...deps.agent, paths: deps.paths, logger: deps.logger }));
    app.use(signInRoute({ signIns: deps.agent.services.signIns }));
  }
  if (deps.setup) app.use(setupRoute(deps.setup));
  const readiness = deps.agent?.services.readiness;
  const gate = readiness ? { assertConnected: () => readiness.assertConfigured() } : {};
  if (deps.conversation && deps.serverConfig) {
    app.use(
      taskRoute({
        ...deps.conversation,
        config: deps.serverConfig,
        ...(deps.ingestion ? { uploads: deps.ingestion.uploads } : {}),
        ...(deps.disclosure ? { disclosure: deps.disclosure.service } : {}),
        ...(deps.history ? { history: deps.history.history } : {}),
        ...gate,
        ...(deps.setup ? { onSampleTask: (sampleId: string, taskId: number) => deps.setup!.setup.recordSample(sampleId, taskId) } : {}),
      }),
    );
    if (deps.ingestion)
      app.use(
        uploadRoute({
          uploads: deps.ingestion.uploads,
          tasks: deps.conversation.tasks,
          config: deps.serverConfig,
          ...(deps.ingestion.tables ? { tables: deps.ingestion.tables } : {}),
        }),
      );
    app.use(
      executionRoute({ ...deps.conversation, config: deps.serverConfig }),
    );
    if (deps.disclosure) {
      app.use(disclosureRoute({ disclosure: deps.disclosure.service, transmissions: deps.disclosure.transmissions, consents: deps.disclosure.consents }));
      app.use(clarificationRoute({ clarifications: deps.disclosure.clarifications, service: deps.disclosure.clarificationService, ...(deps.libraries ? { librarySets: deps.libraries.sets } : {}) }));
    }
    if (deps.generation) app.use(generationRoute({ generation: deps.generation.service, config: deps.serverConfig, ...gate }));
    if (deps.verification) app.use(verificationRoute({ ...deps.verification, config: deps.serverConfig, ...(readiness ? { isConnected: async () => (await readiness.current()).status !== 'unconfigured' } : {}) }));
    if (deps.miniApps) app.use(miniAppRoute({ ...deps.miniApps, config: deps.serverConfig, ...gate }));
    if (deps.templates) app.use(templateRoute({ ...deps.templates, config: deps.serverConfig, ...gate }));
  }
  if (deps.artifacts) app.use(artifactRoute({ ...deps.artifacts, logger: deps.logger }));
  if (deps.history) app.use(historyRoute({ ...deps.history, logger: deps.logger }));
  if (deps.home) app.use(homeRoute({ ...deps.home, logger: deps.logger }));
  deps.configureRoutes?.(app);
  app.use((_request, _response, next) =>
    next(
      new AutoMateError(
        ERROR_CODES.NOT_FOUND,
        'The requested page was not found.',
      ),
    ),
  );
  app.use(errorHandler(deps.logger));
  return app;
}
