/**
 * The agent barrel — the ONLY module the rest of the server imports.
 *
 * Everything Pi-specific lives under `adapters/pi/` and is confined there by
 * lint rule and by the boundary test in `src/__tests__/agent-boundary.test.ts`.
 * A consumer that needs an agent session asks for one here and never learns
 * which SDK is behind it.
 */

import { homedir } from 'node:os';
import type { AgentProvider, AgentSessionOptions, ConnectionCheckResponse } from '@automate/core';
import type { Logger } from 'pino';
import type { AppPaths } from '../config/app-paths';
import { restrictKeyFolder } from '../config/restrict-key-folder';
import { PiConnection } from './adapters/pi/pi-connection';
import { PiAgentProvider, type PiAgentProviderOptions } from './adapters/pi/provider';
import { AgentConfigStore, resolveAuthPath } from './config/agent-config-store';
import type { ProviderConnection } from './provider-connection';
import { ProviderReadiness } from './provider-readiness';
import { SelectionService } from './selection-service';
import { SignInService } from './sign-in-service';

export { AgentConfigStore, resolveAuthPath } from './config/agent-config-store';
export type { AgentConfigStoreOptions } from './config/agent-config-store';
export type { ProviderCatalogEntry, ProviderConnection, ProviderSelection, SignInPrompt, SignInRequest, TriedKey } from './provider-connection';
export { ProviderReadiness, observeProvider } from './provider-readiness';
export { SelectionService } from './selection-service';
export { SignInService, SIGN_IN_TIME_LIMIT_MS } from './sign-in-service';
export { runAgentSmoke, AGENT_SMOKE_PROMPT_VERSION, createStatusTool } from './adapters/pi/smoke';
export type { AgentSmokeOptions, AgentSmokeReport } from './adapters/pi/smoke';
export { FakeAgentProvider, FakeAgentSession } from './testing/fake-agent-provider';
export type { FakeAgentScript } from './testing/fake-agent-provider';

/** Dependencies for {@link createAgentProvider}. */
export interface AgentProviderDependencies {
  /** Resolved application paths supplying every pinned Pi location. */
  readonly paths: AppPaths;
  /** Logger for session lifecycle events. */
  readonly logger: Logger;
  /** Custom tools registered for every session. Pi's built-ins stay disabled either way. */
  readonly customTools?: PiAgentProviderOptions['customTools'];
  /** Test seams forwarded to the adapter; production callers omit these. */
  readonly overrides?: Pick<PiAgentProviderOptions, 'createSession' | 'createModelRuntime' | 'mapContext'>;
}

/**
 * Build the server's agent provider.
 *
 * @param deps Application paths, the logger, and any custom tools.
 * @returns An `AgentProvider` whose sessions expose only the seam.
 * @example const session = await createAgentProvider({ paths, logger }).open(options)
 */
export function createAgentProvider(deps: AgentProviderDependencies): AgentProvider {
  return new PiAgentProvider({
    piDir: deps.paths.piDir,
    modelsPath: deps.paths.piModelsFile,
    sessionStagingDir: deps.paths.piSessionStagingDir,
    resolveAuthPath: (auth: AgentSessionOptions['auth']) => resolveAuthPath(auth, deps.paths),
    logger: deps.logger,
    homeDir: homedir(),
    ...(deps.customTools !== undefined ? { customTools: deps.customTools } : {}),
    ...deps.overrides,
  });
}

/** Everything about connecting to the AI service, built once per server. */
export interface AgentServices {
  readonly configStore: AgentConfigStore;
  readonly connection: ProviderConnection;
  readonly readiness: ProviderReadiness;
  readonly selection: SelectionService;
  readonly signIns: SignInService;
  /** Tell readiness, and setup, how a check ended. */
  readonly recordCheck: (check: ConnectionCheckResponse) => void;
  /** Close the folder with the saved sign-in to other accounts, logging when that fails. */
  readonly protectSavedSignIn: () => Promise<boolean>;
}

/** Dependencies for {@link createAgentServices}. */
export interface AgentServicesDependencies {
  readonly paths: AppPaths;
  readonly logger: Logger;
  /** A stable random id for this installation, created on first use. */
  readonly getInstallationId: () => string;
  /** Called after a check that worked, with the provider it was for. */
  readonly onWorks?: (provider: string) => void;
  /** A scripted connection (tests). */
  readonly connection?: ProviderConnection;
  readonly restrictKeyFolder?: (dir: string) => Promise<boolean>;
  readonly signInTimeLimitMs?: number;
}

/**
 * Compose the services behind setup, Settings, and the readiness check.
 *
 * @param deps Paths, the logger, the installation id, and the test seams.
 * @returns The services, sharing one configuration store and one readiness.
 * @example const agent = createAgentServices({ paths, logger, getInstallationId });
 */
export function createAgentServices(deps: AgentServicesDependencies): AgentServices {
  const { paths, logger } = deps;
  const configStore = new AgentConfigStore({ paths, logger });
  const connection = deps.connection ?? new PiConnection({
    piDir: paths.piDir, managedAuthPath: paths.piAuthFile, modelsPath: paths.piModelsFile, sessionStagingDir: paths.piSessionStagingDir,
    getInstallationId: deps.getInstallationId, logger, homeDir: homedir(),
  });
  const readiness = new ProviderReadiness({ configStore, connection });
  const recordCheck = (check: ConnectionCheckResponse): void => {
    readiness.record(check.status);
    if (check.status === 'works' && check.provider !== null) deps.onWorks?.(check.provider);
  };
  const protectSavedSignIn = async (): Promise<boolean> => {
    const restricted = await (deps.restrictKeyFolder ?? restrictKeyFolder)(paths.piDir);
    if (!restricted) logger.warn('the folder with the saved sign-in could not be closed to other accounts');
    return restricted;
  };
  const shared = { configStore, connection, onCheck: recordCheck, onChange: () => readiness.clear(), logger };
  return {
    configStore, connection, readiness, recordCheck, protectSavedSignIn,
    selection: new SelectionService(shared),
    signIns: new SignInService({ ...shared, restrictKeyFolder: protectSavedSignIn, ...(deps.signInTimeLimitMs !== undefined ? { timeLimitMs: deps.signInTimeLimitMs } : {}) }),
  };
}
