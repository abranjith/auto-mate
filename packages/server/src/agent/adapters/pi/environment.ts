/**
 * The app-owned Pi runtime environment (FEAT-102 TASK-004).
 *
 * Every Pi path is pinned under the Auto-Mate data root and settings are
 * supplied in memory — the developer's interactive `~/.pi` installation and any
 * project-local `.pi/settings.json` are never consulted. The resource loader is
 * fully controlled: it yields exactly the caller-supplied system prompt and
 * zero extensions, skills, prompt templates, themes, and context files.
 *
 * Using the person's own Pi `auth.json` is an explicit choice
 * (`auth.mode: 'personal-pi'`). It changes the auth path and
 * nothing else — `enumerate()` is the assertable evidence of that.
 */

import { existsSync } from 'node:fs';
import { DefaultResourceLoader, ModelRuntime, SettingsManager, type ResourceLoader } from '@earendil-works/pi-coding-agent';
import { InMemoryCredentialStore, type CredentialStore } from '@earendil-works/pi-ai';
import type { AgentAuthSelection, AgentAuthSource } from '@automate/core';

/** Where the credential authenticating a session came from, including the absent case. */
export type PiAuthSource = AgentAuthSource | 'unavailable';

/** Factory for the pinned model runtime. Tests inject a spy so no test ever reaches the network. */
export type ModelRuntimeFactory = (options: {
  /** Used instead of the file at `authPath` when given. */
  credentials?: CredentialStore;
  authPath: string;
  modelsPath: string;
  allowModelNetwork: boolean;
  signal?: AbortSignal;
}) => Promise<ModelRuntime>;

/** Options for {@link createPiEnvironment}. */
export interface PiEnvironmentOptions {
  /** Pinned Pi config root, `<dataRoot>/pi`. */
  readonly piDir: string;
  /** Effective credential file: the managed store, or the personal opt-in path. */
  readonly authPath: string;
  /** Pinned custom/local model definitions, `<dataRoot>/pi/models.json`. */
  readonly modelsPath: string;
  /** Pinned staging directory for sessions not yet placed under an execution. */
  readonly sessionStagingDir: string;
  /** Working directory recorded for the session. Never used for resource discovery. */
  readonly cwd: string;
  /** The complete system prompt — the only prompt source the loader yields. */
  readonly systemPrompt: string;
  /** Provider key used for credential status resolution. */
  readonly provider: string;
  /** Configured credential selection; decides how a stored credential is labelled. */
  readonly auth: AgentAuthSelection;
  /** Caller cancellation for runtime construction. */
  readonly signal?: AbortSignal;
  /** Runtime factory override (tests). */
  readonly createModelRuntime?: ModelRuntimeFactory;
  /** A store to use instead of the credential file. */
  readonly credentials?: CredentialStore;
}

/** Effective paths and resources of a constructed environment — the isolation evidence surface. */
export interface PiEnvironmentEnumeration {
  readonly agentDir: string;
  readonly authPath: string;
  readonly modelsPath: string;
  readonly sessionStagingDir: string;
  /** Settings never come from disk. */
  readonly settingsSource: 'in-memory';
  readonly systemPrompt: string | undefined;
  readonly appendSystemPrompt: readonly string[];
  readonly extensions: readonly string[];
  readonly skills: readonly string[];
  readonly prompts: readonly string[];
  readonly themes: readonly string[];
  readonly contextFiles: readonly string[];
}

/** A fully constructed, pinned Pi runtime environment. */
export interface PiEnvironment {
  readonly agentDir: string;
  readonly authPath: string;
  readonly modelsPath: string;
  readonly sessionStagingDir: string;
  readonly modelRuntime: ModelRuntime;
  readonly settingsManager: SettingsManager;
  readonly resourceLoader: ResourceLoader;
  /** Which credential source will authenticate this session. */
  readonly authSource: PiAuthSource;
  /** Enumerate the effective paths and resources. @returns The evidence the isolation claim is asserted against. @example environment.enumerate().skills */
  enumerate(): PiEnvironmentEnumeration;
}

/**
 * Release a runtime: stop its background work and wait for credential writes,
 * so a sign-in refreshed just before exit is not lost. Never throws, because a
 * failed cleanup must not fail a run or a status check.
 *
 * @param runtime The runtime to release.
 * @param onError Receives the reason when cleanup fails.
 * @example await disposeRuntime(runtime, (cause) => logger.warn({ err: cause }, 'cleanup failed'))
 */
export async function disposeRuntime(runtime: Pick<ModelRuntime, 'dispose'>, onError: (cause: unknown) => void): Promise<void> {
  try { await runtime.dispose(); }
  catch (cause) { onError(cause); }
}

/** Which credentials and model definitions a runtime reads. */
export interface PiRuntimeLocation {
  /** Effective credential file: the managed store, or the person's own Pi sign-in. */
  readonly authPath: string;
  /** Pinned custom/local model definitions. */
  readonly modelsPath: string;
  /** Whose file `authPath` is. */
  readonly mode: AgentAuthSelection['mode'];
  /** A store to use instead of the file, for example to try a key without saving it. */
  readonly credentials?: CredentialStore;
  readonly signal?: AbortSignal;
  /** Runtime factory override (tests). */
  readonly createModelRuntime?: ModelRuntimeFactory;
}

/**
 * Construct a runtime that never reaches the network by itself.
 *
 * Pi creates an empty file when asked to read a missing one. The person's own
 * folder must stay untouched, so a missing personal file becomes an empty
 * in-memory store instead.
 *
 * @param location The credential file or store, the model definitions, and whose file it is.
 * @returns The runtime. The caller releases it with {@link disposeRuntime}.
 * @example const runtime = await openPiRuntime({ authPath, modelsPath, mode: 'managed' });
 */
export async function openPiRuntime(location: PiRuntimeLocation): Promise<ModelRuntime> {
  const create = location.createModelRuntime ?? ((options) => ModelRuntime.create(options));
  const credentials = location.credentials
    ?? (location.mode === 'personal-pi' && !existsSync(location.authPath) ? new InMemoryCredentialStore() : undefined);
  return create({
    ...(credentials !== undefined ? { credentials } : {}),
    authPath: location.authPath,
    modelsPath: location.modelsPath,
    // A local-first app must not make a network call the user did not ask for.
    allowModelNetwork: false,
    ...(location.signal !== undefined ? { signal: location.signal } : {}),
  });
}

/**
 * Normalize Pi's credential-source vocabulary onto Auto-Mate's.
 *
 * A stored credential owns its provider even when it does not resolve, for
 * example a key command that fails. Pi then reports `configured: false` with the
 * source still `stored`, and requests would fail, so that counts as unavailable.
 * Every other source is only reported when it resolves.
 *
 * @param runtime The constructed model runtime.
 * @param provider Provider key to resolve.
 * @param mode The configured credential selection, which labels a stored credential.
 * @returns The effective source, or `unavailable` when nothing resolves.
 * @example resolveAuthSource(runtime, providerId, 'managed')
 */
export function resolveAuthSource(
  runtime: Pick<ModelRuntime, 'getProviderAuthStatus'>,
  provider: string,
  mode: AgentAuthSelection['mode'],
): PiAuthSource {
  const stored: AgentAuthSource = mode === 'personal-pi' ? 'personal-pi' : 'managed';
  let status;
  try { status = runtime.getProviderAuthStatus(provider); }
  catch { return 'unavailable'; }
  switch (status.source) {
    case 'stored':
      return status.configured ? stored : 'unavailable';
    case 'runtime':
      return stored;
    case 'environment':
    case 'fallback':
      return 'environment';
    case 'models_json_key':
    case 'models_json_command':
      return 'managed';
    default:
      return status.configured ? stored : 'unavailable';
  }
}

/**
 * Build a pinned, app-owned Pi environment.
 *
 * @param options Pinned paths, the working directory, the system prompt, and the credential selection.
 * @returns The constructed environment with its runtime, in-memory settings, and a reloaded controlled resource loader.
 * @example await createPiEnvironment({ piDir, authPath, modelsPath, sessionStagingDir, cwd, systemPrompt, provider, auth })
 */
export async function createPiEnvironment(options: PiEnvironmentOptions): Promise<PiEnvironment> {
  const modelRuntime = await openPiRuntime({
    authPath: options.authPath,
    modelsPath: options.modelsPath,
    mode: options.auth.mode,
    ...(options.credentials !== undefined ? { credentials: options.credentials } : {}),
    ...(options.createModelRuntime !== undefined ? { createModelRuntime: options.createModelRuntime } : {}),
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  });

  // In-memory settings with pinned overrides. Never `SettingsManager.create`,
  // which reads `~/.pi` and the project directory from disk.
  const settingsManager = SettingsManager.inMemory(
    {
      compaction: { enabled: true },
      defaultProjectTrust: 'never',
      enableAnalytics: false,
      // Warming re-sends the last request to keep a provider's cache alive. It costs money, can fire
      // while a run waits for a person, and is in no turn's usage, so neither the shown cost nor the
      // spending limit would count it.
      cacheWarming: 'off',
      enableSkillCommands: false,
      quietStartup: true,
      sessionDir: options.sessionStagingDir,
    },
    { projectTrusted: false },
  );

  const resourceLoader = new DefaultResourceLoader({
    cwd: options.cwd,
    agentDir: options.piDir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    systemPrompt: options.systemPrompt,
    // Belt and braces: even if a discovery path slipped past the no-* flags,
    // the overrides force the caller-supplied prompt and nothing else.
    systemPromptOverride: () => options.systemPrompt,
    appendSystemPromptOverride: () => [],
  });
  try { await resourceLoader.reload(); }
  catch (cause) {
    // The caller never sees this runtime, so it is released here; the load failure is the one worth reporting.
    await disposeRuntime(modelRuntime, () => undefined);
    throw cause;
  }

  const enumerate = (): PiEnvironmentEnumeration => ({
    agentDir: options.piDir,
    authPath: options.authPath,
    modelsPath: options.modelsPath,
    sessionStagingDir: options.sessionStagingDir,
    settingsSource: 'in-memory',
    systemPrompt: resourceLoader.getSystemPrompt(),
    appendSystemPrompt: resourceLoader.getAppendSystemPrompt(),
    extensions: resourceLoader.getExtensions().extensions.map((extension) => extension.path),
    skills: resourceLoader.getSkills().skills.map((skill) => skill.name),
    prompts: resourceLoader.getPrompts().prompts.map((prompt) => prompt.name),
    themes: resourceLoader.getThemes().themes.map((theme) => theme.name ?? 'unnamed'),
    contextFiles: resourceLoader.getAgentsFiles().agentsFiles.map((file) => file.path),
  });

  return {
    agentDir: options.piDir,
    authPath: options.authPath,
    modelsPath: options.modelsPath,
    sessionStagingDir: options.sessionStagingDir,
    modelRuntime,
    settingsManager,
    resourceLoader,
    authSource: resolveAuthSource(modelRuntime, options.provider, options.auth.mode),
    enumerate,
  };
}
