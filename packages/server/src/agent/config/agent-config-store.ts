import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Value } from '@sinclair/typebox/value';
import { AgentAuthUnavailableError, AgentConfigSchema, ConfigurationError, DEFAULT_AGENT_CONFIG, type AgentAuthSelection, type AgentConfig } from '@automate/core';
import type { Logger } from 'pino';
import type { AppPaths } from '../../config/app-paths';
import { personalPiAuthPath } from '../adapters/pi/personal-pi-sign-in';

/** Dependencies for {@link AgentConfigStore}. */
export interface AgentConfigStoreOptions {
  /** Resolved application paths; `agentConfigFile` is the singleton document. */
  readonly paths: AppPaths;
  /** Logger for save events. Never logs a path outside the data root. */
  readonly logger: Logger;
}

/** Name the first schema violation in plain English, for a `ConfigurationError` message. */
function describeFirstError(config: unknown): string {
  const [first] = [...Value.Errors(AgentConfigSchema, config)];
  if (first === undefined) return 'the document did not match the expected shape';
  const field = first.path.replace(/^\//, '').replace(/\//g, '.') || 'the document root';
  return `"${field}" is invalid (${first.message})`;
}

/**
 * Load, validate, and atomically save the app-owned agent selection.
 *
 * The file is a singleton: one document, no id, no collection. Writes go to
 * `agent.json.tmp` and are renamed, so a crash mid-write cannot leave a
 * truncated config that bricks startup.
 */
export class AgentConfigStore {
  constructor(private readonly options: AgentConfigStoreOptions) {}

  /** Read the saved selection. @returns The stored config, or null when nobody has chosen a provider yet. @throws ConfigurationError naming the offending field when the file is present but invalid. @example store.load()?.model */
  load(): AgentConfig | null {
    const file = this.options.paths.agentConfigFile;
    if (!existsSync(file)) return null;
    let parsed: unknown;
    try { parsed = JSON.parse(readFileSync(file, 'utf8')); }
    catch (cause) { throw new ConfigurationError('The agent configuration file is not readable JSON. Delete it and connect an AI service again.', cause); }
    if (!Value.Check(AgentConfigSchema, parsed)) {
      throw new ConfigurationError(`The agent configuration is invalid: ${describeFirstError(parsed)}. Correct it on the Settings page or delete the file and connect an AI service again.`);
    }
    return parsed;
  }

  /** Read the saved selection where one is needed to go on. @returns The stored config. @throws AgentAuthUnavailableError when nobody has chosen a provider yet. @example store.require().model */
  require(): AgentConfig {
    const config = this.load();
    if (config === null) throw new AgentAuthUnavailableError();
    return config;
  }

  /** Validate and persist a selection atomically. @param config The complete selection to store. @returns The stored config with a fresh `updatedAt`. @throws ConfigurationError when the selection is invalid or cannot be written. @example store.save({ ...current, model: 'another-model' }) */
  save(config: AgentConfig): AgentConfig {
    const stamped: AgentConfig = { ...config, version: DEFAULT_AGENT_CONFIG.version, updatedAt: new Date().toISOString() };
    if (!Value.Check(AgentConfigSchema, stamped)) {
      throw new ConfigurationError(`The agent configuration is invalid: ${describeFirstError(stamped)}.`);
    }
    const file = this.options.paths.agentConfigFile;
    const temporary = `${file}.tmp`;
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(temporary, `${JSON.stringify(stamped, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
      renameSync(temporary, file);
    } catch (cause) {
      // A failed write must leave the previous valid file intact.
      rmSync(temporary, { force: true });
      throw new ConfigurationError('The agent configuration could not be saved. Check that the application data directory is writable.', cause);
    }
    this.options.logger.info({ provider: stamped.provider, model: stamped.model, thinking: stamped.thinking, authMode: stamped.auth.mode }, 'agent configuration saved');
    return stamped;
  }
}

/** Resolve the credential file a selection points at. @param auth The credential selection. @param paths Resolved application paths. @returns Auto-Mate's own store, or the person's Pi sign-in, which may not exist. @example resolveAuthPath(config.auth, paths) */
export function resolveAuthPath(auth: AgentAuthSelection, paths: AppPaths): string {
  return auth.mode === 'managed' ? paths.piAuthFile : personalPiAuthPath(auth);
}
