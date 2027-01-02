// Shared FEAT-110 test support: the whole route surface — conversation,
// ingestion, disclosure, generation, verification, runtime, artifacts,
// history, home, saved tasks, and mini apps — over a verification harness on a loopback port. Not a test file.
import type { Server } from 'node:http';
import type { Express } from 'express';
import pino, { type Logger } from 'pino';
import { DEFAULT_AGENT_CONFIG, UPLOAD_LIMIT_DEFAULTS, computeRuntimeFingerprint } from '@automate/core';
import { createApp } from '../../app';
import { createAgentServices } from '../../agent/index';
import { SetupService } from '../../setup/setup-service';
import { AppMetaRepository } from '../../db/repositories/app-meta-repository';
import { ScriptedConnection } from '../../agent/testing/scripted-connection';
import { getArtifactConfig, type ServerConfig } from '../../config/env';
import { ArtifactService } from '../../artifacts/artifact-service';
import type { RuntimeProvisioner } from '../../execution/runtime-provisioner';
import { HistoryRepository } from '../../db/repositories/history-repository';
import { HomeRepository } from '../../db/repositories/home-repository';
import { TaskDeletionService } from '../../history/task-deletion-service';
import { UploadFileStore } from '../../ingestion/upload-file-store';
import { ProfileService } from '../../ingestion/profile-service';
import { UploadService } from '../../ingestion/upload-service';
import { UploadTableService } from '../../ingestion/upload-table-service';
import { FAKE_RUNTIME } from '../../verification/testing/fake-runtime-probe';
import { reuseServices, seedRuntime } from './reuse-harness';
import { createVerificationHarness, type VerificationHarness, type VerificationHarnessOptions } from './verification-harness';

/** A debug-level logger whose every line is kept, for "never logged" assertions. */
export function capturingLogger(): { logger: Logger; lines: string[] } {
  const lines: string[] = [];
  return { lines, logger: pino({ level: 'debug' }, { write: (line: string) => { lines.push(line); } }) };
}

/** What a whole-app test can change. */
export interface FullAppOptions extends VerificationHarnessOptions {
  readonly logger?: Logger;
  /** A scripted AI service of the test's own. */
  readonly connection?: ScriptedConnection;
  /** False starts without a sign-in, as a new installation does. */
  readonly connected?: boolean;
  /** True reports Python as prepared. */
  readonly pythonReady?: boolean;
  readonly configureRoutes?: (app: Express) => void;
}

/** Start every router over a fresh harness. Call `close()` in `afterEach`. */
export async function startFullApp(options: FullAppOptions = {}) {
  const setupRef: { current?: SetupService } = {};
  const h: VerificationHarness = await createVerificationHarness({ onApproved: () => undefined, onAccepted: (id) => setupRef.current?.onAccepted(id), ...options });
  const logger = options.logger ?? h.logger;
  const config: ServerConfig = { host: '127.0.0.1', port: 0, logLevel: 'silent', maxConcurrentExecutions: 5, allowedOrigins: [], nodeEnv: 'test' };
  const files = new UploadFileStore(h.store.paths);
  const limits = { ...UPLOAD_LIMIT_DEFAULTS };
  const profiler = new ProfileService({ uploads: h.repos.uploads, profiles: h.repos.profiles, store: files, limits, logger: h.logger });
  const uploads = new UploadService({ uploads: h.repos.uploads, profiles: h.repos.profiles, store: files, profiler, limits, logger: h.logger });
  const provisioner = { getReadiness: () => (options.pythonReady ? { ready: true, environment: null, reason: null } : { ready: false, environment: null, reason: 'Not prepared.' }), ensureRuntime: () => Promise.resolve({ row: {}, prepared: false }) } as unknown as RuntimeProvisioner;
  const artifactConfig = getArtifactConfig({});
  const artifacts = new ArtifactService({ paths: h.store.paths, artifacts: h.repos.artifacts, scriptRuns: h.repos.scriptRuns, executions: h.repos.executions, tasks: h.repos.tasks, config: artifactConfig, maxInflatedBytes: 1 << 30 });
  const history = new HistoryRepository(h.store.connection);
  const deletion = new TaskDeletionService({ paths: h.store.paths, tasks: h.repos.tasks, executions: h.repos.executions, registry: h.registry, logger });
  const connection = options.connection ?? new ScriptedConnection();
  const agent = createAgentServices({ paths: h.store.paths, logger: h.logger, getInstallationId: () => 'installation-1', connection, onWorks: (provider) => setupRef.current?.confirmProvider(provider), restrictKeyFolder: () => Promise.resolve(true) });
  // Connected by default, as an installation that is in use is. A test clears `connection.saved` to disconnect it.
  if (options.connected ?? true) {
    connection.saved.add('acme');
    agent.configStore.save({ ...DEFAULT_AGENT_CONFIG, provider: 'acme', model: 'acme-small' });
  }
  const reuse = reuseServices(h);
  const { templates, save, edit, compatibility, runs, repairs } = reuse;
  if (options.pythonReady) seedRuntime(reuse, { runtimeFingerprint: computeRuntimeFingerprint(FAKE_RUNTIME), runtimeDetail: JSON.stringify(FAKE_RUNTIME) });
  const setup = new SetupService({ meta: new AppMetaRepository(h.store.connection), configStore: agent.configStore, connection, tasks: h.repos.tasks, executions: h.repos.executions, logger });
  setupRef.current = setup;
  const app = createApp({
    setup: { setup },
    logger, dataRoot: h.store.root, version: 'test', paths: h.store.paths, getSchemaVersion: () => '9', serverConfig: config,
    agent: { services: agent, runSmoke: () => Promise.reject(new Error('not in this test')) },
    conversation: { tasks: h.repos.tasks, executions: h.repos.executions, events: h.repos.events, registry: h.registry, disclosure: h.disclosure, preflight: h.preflight, consents: h.repos.consents },
    ingestion: { uploads, tables: { service: new UploadTableService({ uploads: h.repos.uploads, store: files, limits: { maxTableScanRows: artifactConfig.maxTableScanRows, maxInflatedBytes: 1 << 30 } }), maxPageRows: artifactConfig.maxTablePageRows } },
    disclosure: { service: h.disclosure, transmissions: h.repos.transmissions, consents: h.repos.consents, clarifications: h.repos.clarifications, clarificationService: h.clarificationService },
    generation: { service: h.service },
    verification: { verification: h.verification, intents: h.intents, approval: h.approval, runs: h.scriptRun, review: h.review, assertCapacity: () => h.registry.assertCapacity() },
    runtime: { provisioner, platform: 'linux' },
    libraries: { allowed: h.repos.allowed, sets: h.repos.librarySets },
    artifacts: { artifacts, root: h.store.root, config, maxTablePageRows: artifactConfig.maxTablePageRows },
    history: { history, tasks: h.repos.tasks, deletion, config },
    miniApps: { service: h.miniApps.service, changes: h.miniApps.changes },
    home: { history, home: new HomeRepository(h.store.connection) },
    templates: { templates, reuse: h.repos.reuse, history, executions: h.repos.executions, save, edit, compatibility, runs, repairs },
    ...(options.configureRoutes ? { configureRoutes: options.configureRoutes } : {}),
  });
  const server: Server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('No address');
  config.port = address.port;
  return {
    app, server, h, agent, connection, setup, history, deletion, config, base: `http://127.0.0.1:${address.port}`,
    async close(): Promise<void> {
      for (const { id } of h.store.connection.client.prepare('select id from execution').all() as { id: number }[]) if (h.registry.isLive(id)) await h.registry.abort(id);
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await h.dispose();
    },
  };
}
export type FullApp = Awaited<ReturnType<typeof startFullApp>>;
