import { existsSync } from 'node:fs';
import { Router, type RequestHandler, type Response } from 'express';
import { Value } from '@sinclair/typebox/value';
import {
  AgentConfigInvalidError, AgentConfigUpdateSchema, AgentModelNotFoundError, AgentStartupError, CONNECTION_WORKS_MESSAGE,
  DEFAULT_AGENT_CONFIG, UseSignInRequestSchema, ValidationError, describeProviderProblem, providerProblemForCode,
  type AgentConfig, type AgentConfigUpdate, type AgentError, type ConnectionStatus, type ConnectionTestResponse, type UseSignInRequest,
} from '@automate/core';
import type { Logger } from 'pino';
import type { AppPaths } from '../config/app-paths';
import { resolveAuthPath, runAgentSmoke, type AgentServices, type AgentSmokeOptions, type AgentSmokeReport } from '../agent/index';

/**
 * How long one connection test may run before it is aborted.
 *
 * Measured against a real provider, a cold first call took ~86 s (a warm one
 * ~24 s), so the bound is set well clear of that. It exists to stop a hung
 * provider holding the request open forever, not to police slow models.
 */
const CONNECTION_TEST_TIMEOUT_MS = 180_000;

/** Dependencies for {@link agentRoute}. */
export interface AgentRouteDependencies {
  /** Resolved application paths supplying every pinned Pi location. */
  readonly paths: AppPaths;
  /** The configuration store and the services that check and switch the connection. */
  readonly services: AgentServices;
  /** Logger for configuration and connection-test events. */
  readonly logger: Logger;
  /** Smoke runner override (tests); production uses the real one. */
  readonly runSmoke?: typeof runAgentSmoke;
}

/** Answers about a sign-in must not be kept by the browser. */
export const noStore: RequestHandler = (_request, response, next) => {
  response.setHeader('Cache-Control', 'no-store');
  next();
};

/** Run an async handler and pass its failure to the shared error envelope. */
export function handle(work: (request: Parameters<RequestHandler>[0], response: Response) => Promise<void>): RequestHandler {
  return (request, response, next) => { work(request, response).catch(next); };
}

/** Name the first schema violation in a rejected body, so the message is actionable. */
function describeFirstError(body: unknown): string {
  const [first] = [...Value.Errors(AgentConfigUpdateSchema, body)];
  if (first === undefined) return 'the request body did not match the expected shape';
  const field = first.path.replace(/^\//, '').replace(/\//g, '.') || 'the request body';
  return `"${field}" is invalid (${first.message})`;
}

/** Count normalized events by type, for the connection-test summary. */
function countEvents(events: readonly { type: string }[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const event of events) counts[event.type] = (counts[event.type] ?? 0) + 1;
  return counts;
}

/** The parts of a test response that say how it ended. */
type TestOutcome = Pick<ConnectionTestResponse, 'ok' | 'status' | 'technicalMessage' | 'error'>;

/** Word a failed test like the quick check. A failure with another cause keeps its own code and message. */
function failedTest(error: AgentError | null): TestOutcome {
  const problem = error === null ? describeProviderProblem('temporary') : providerProblemForCode(error.code);
  const technical = error?.detail ? { technicalMessage: error.detail } : {};
  if (!problem) return { ok: false, status: 'refused', ...technical, error: { code: error!.code, message: error!.message } };
  return { ok: false, status: problem.status, ...technical, error: { code: problem.code, message: `${problem.headline} ${problem.message}` } };
}

/** Read how a finished smoke session ended. One stopped by the time limit counts as a temporary problem. */
function outcomeOf(report: AgentSmokeReport): TestOutcome {
  if (report.result.outcome === 'completed') return { ok: true, status: 'works' };
  const failed = report.events.filter((event) => event.type === 'failed').at(-1);
  return failedTest(failed?.type === 'failed' ? failed.error : null);
}

/** Open one real session and report it. A typed startup failure is an outcome, not a server fault. */
async function testConnection(deps: AgentRouteDependencies, config: AgentConfig): Promise<ConnectionTestResponse> {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), CONNECTION_TEST_TIMEOUT_MS);
  const base = () => ({ model: config.model, provider: config.provider, durationMs: Date.now() - startedAt });
  const options: AgentSmokeOptions = {
    piDir: deps.paths.piDir,
    authPath: resolveAuthPath(config.auth, deps.paths),
    modelsPath: deps.paths.piModelsFile,
    sessionStagingDir: deps.paths.piSessionStagingDir,
    sessionDir: deps.paths.sessionDirFor(`connection-test-${startedAt}`),
    executionId: 'connection-test',
    model: { provider: config.provider, id: config.model, ...(config.thinking !== undefined ? { thinking: config.thinking } : {}) },
    auth: config.auth,
    logger: deps.logger,
    signal: controller.signal,
  };
  try {
    const report = await (deps.runSmoke ?? runAgentSmoke)(options);
    return { ...base(), ...outcomeOf(report), authSource: report.authSource, sessionId: report.sessionId, eventCounts: countEvents(report.events), statusToolInvoked: report.statusToolInvoked };
  } catch (cause) {
    if (!(cause instanceof AgentStartupError)) throw cause;
    return { ...base(), ...failedTest(cause.toAgentError()), eventCounts: {}, statusToolInvoked: false };
  } finally { clearTimeout(timeout); }
}

/** Validate and store a submitted selection. */
async function saveConfig(services: AgentServices, body: unknown): Promise<AgentConfig> {
  if (!Value.Check(AgentConfigUpdateSchema, body)) throw new ValidationError(`The agent configuration could not be saved: ${describeFirstError(body)}.`);
  const current = services.configStore.load();
  const candidate: AgentConfig = { ...DEFAULT_AGENT_CONFIG, ...current, ...(body as AgentConfigUpdate) };
  // The shape was fine but the target does not exist: a configuration problem, with its own code so the page can say so.
  if (candidate.auth.mode === 'personal-pi' && candidate.auth.authPath !== undefined && !existsSync(candidate.auth.authPath)) {
    throw new AgentConfigInvalidError('The Pi sign-in file you named does not exist. Check where it is, or leave the field empty.');
  }
  const entry = (await services.connection.catalog(candidate.auth, candidate)).find(({ id }) => id === candidate.provider);
  if (entry && entry.models.length > 0 && !entry.models.some(({ id }) => id === candidate.model)) throw new AgentModelNotFoundError();
  const saved = services.configStore.save(candidate);
  services.readiness.clear();
  return saved;
}

/** Read the body of a switch request. */
function useRequest(body: unknown): UseSignInRequest {
  const value = body ?? {};
  if (!Value.Check(UseSignInRequestSchema, value)) throw new ValidationError('Choose an AI service from the list.');
  return value;
}

/**
 * Build the agent settings endpoints.
 *
 * They read and write the selection, list what Pi reports, check the
 * connection, and switch between the two sign-ins. No response carries a
 * credential value, and every error flows through the shared envelope with its
 * correlation id — no handler formats an error body itself.
 *
 * @param deps Application paths, the services, the logger, and the test seam.
 * @returns A router mounted by `createApp`.
 * @example app.use(agentRoute({ paths, services, logger }))
 */
export function agentRoute(deps: AgentRouteDependencies): Router {
  const { services } = deps;
  const router = Router();
  router.use('/api/agent', noStore);
  router.get('/api/agent/config', handle(async (_request, response) => { response.json(services.configStore.load()); }));
  router.put('/api/agent/config', handle(async (request, response) => { response.json(await saveConfig(services, request.body)); }));
  router.get('/api/agent/providers', handle(async (_request, response) => {
    const config = services.configStore.load();
    response.json({ providers: await services.connection.catalog(config?.auth ?? DEFAULT_AGENT_CONFIG.auth, config) });
  }));
  router.get('/api/agent/readiness', handle(async (_request, response) => { response.json(await services.readiness.current()); }));
  router.get('/api/agent/personal-sign-in', handle(async (_request, response) => { response.json(await services.selection.findPersonal()); }));
  router.post('/api/agent/use-personal-sign-in', handle(async (request, response) => { response.json(await services.selection.usePersonal(useRequest(request.body))); }));
  router.post('/api/agent/use-separate-sign-in', handle(async (request, response) => { response.json(await services.selection.useSeparate(useRequest(request.body))); }));
  router.post('/api/agent/check', handle(async (_request, response) => { response.json(await services.selection.check()); }));
  router.post('/api/agent/test-connection', handle(async (_request, response) => {
    const config = services.configStore.load();
    if (config === null) {
      response.json({ model: '', provider: '', durationMs: 0, ...failedTest({ code: describeProviderProblem('no_credential').code, message: '' }), eventCounts: {}, statusToolInvoked: false } satisfies ConnectionTestResponse);
      return;
    }
    const result = await testConnection(deps, config);
    services.recordCheck({ status: result.status, code: result.error?.code ?? null, message: result.error?.message ?? CONNECTION_WORKS_MESSAGE, provider: config.provider, model: config.model });
    deps.logger.info({ status: result.status satisfies ConnectionStatus, provider: config.provider, correlationId: response.locals.correlationId }, 'connection tested');
    response.json(result);
  }));
  return router;
}
