import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pino from 'pino';
import { AgentModelNotFoundError, DEFAULT_AGENT_CONFIG, ValidationError, type AgentConfig, type ConnectionCheckResponse } from '@automate/core';
import { AgentConfigStore, SelectionService } from '../../agent/index';
import { ScriptedConnection, catalogEntry, type ScriptedConnectionOptions } from '../../agent/testing/scripted-connection';
import { ensureAppDirectories, getAppPaths } from '../../config/app-paths';

const temporary: string[] = [];
afterEach(() => { temporary.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })); });
const CONFIG: AgentConfig = { ...DEFAULT_AGENT_CONFIG, provider: 'acme', model: 'acme-small' };
const TWO = [catalogEntry(), catalogEntry({ id: 'other', label: 'Other AI', models: [{ id: 'other-1', label: 'Other 1' }], suggestedModel: null })];

function setup(options: ScriptedConnectionOptions = {}, config: AgentConfig | null = null) {
  const root = mkdtempSync(path.join(tmpdir(), 'automate-selection-'));
  temporary.push(root);
  const paths = getAppPaths(root);
  ensureAppDirectories(paths);
  const logger = pino({ level: 'silent' });
  const configStore = new AgentConfigStore({ paths, logger });
  if (config) configStore.save(config);
  const connection = new ScriptedConnection(options);
  const checks: ConnectionCheckResponse[] = [];
  const onChange = vi.fn();
  return { paths, configStore, connection, checks, onChange, selection: new SelectionService({ configStore, connection, onCheck: (check) => { checks.push(check); }, onChange, logger }) };
}

describe('adoptStartingChoice', () => {
  it('uses the provider and model Pi would start with, sending nothing', async () => {
    const { selection, configStore, connection } = setup({ starting: { provider: 'acme', model: 'acme-large' } });
    await expect(selection.adoptStartingChoice()).resolves.toBe(true);
    expect(configStore.load()).toMatchObject({ provider: 'acme', model: 'acme-large', auth: { mode: 'managed' } });
    expect(connection.checks).toEqual([]);
  });
  it('leaves nothing chosen when Pi finds no credential, also when the person has a Pi sign-in of their own', async () => {
    const { selection, configStore } = setup({ personal: ['acme'] });
    await expect(selection.adoptStartingChoice()).resolves.toBe(false);
    expect(configStore.load()).toBeNull();
  });
  it('never replaces a saved choice', async () => {
    const { selection, configStore, connection } = setup({ starting: { provider: 'other', model: 'x' } }, CONFIG);
    const asked = vi.spyOn(connection, 'startingChoice');
    await expect(selection.adoptStartingChoice()).resolves.toBe(false);
    expect(configStore.require().provider).toBe('acme');
    expect(asked).not.toHaveBeenCalled();
  });
  it('lets the server start when Pi, or the saved file, cannot be read', async () => {
    const { selection, connection, paths } = setup();
    connection.startingChoice = () => Promise.reject(new Error('broken'));
    await expect(selection.adoptStartingChoice()).resolves.toBe(false);
    writeFileSync(paths.agentConfigFile, '{');
    await expect(selection.adoptStartingChoice()).resolves.toBe(false);
  });
});

describe('using what Pi already has', () => {
  it('switches, checks once, and tells the others', async () => {
    const { selection, configStore, connection, checks, onChange } = setup({ personal: ['acme'] });
    const result = await selection.usePersonal({});
    expect(result).toEqual({ outcome: 'used', providers: [{ id: 'acme', label: 'Acme AI' }], provider: 'acme', check: checks[0] });
    expect(checks.map(({ status }) => status)).toEqual(['works']);
    expect(configStore.require()).toMatchObject({ provider: 'acme', model: 'acme-small', auth: { mode: 'personal-pi' } });
    expect(connection.checks).toHaveLength(1);
    expect(onChange).toHaveBeenCalledTimes(1);
  });
  it('asks which one when several fit and none is in use, changing nothing', async () => {
    const { selection, configStore, connection, onChange } = setup({ entries: TWO, personal: ['acme', 'other'] });
    await expect(selection.usePersonal({})).resolves.toMatchObject({ outcome: 'choose_provider', providers: [{ id: 'acme' }, { id: 'other' }], check: null });
    expect(configStore.load()).toBeNull();
    expect(connection.checks).toEqual([]);
    expect(onChange).not.toHaveBeenCalled();
  });
  it('keeps the provider in use when it is one of several', async () => {
    const { selection } = setup({ entries: TWO, personal: ['acme', 'other'] }, CONFIG);
    await expect(selection.usePersonal({})).resolves.toMatchObject({ outcome: 'used', provider: 'acme' });
  });
  it('asks for a model when none can be recommended, then takes the answer', async () => {
    const { selection, configStore } = setup({ entries: TWO, personal: ['other'] });
    await expect(selection.usePersonal({})).resolves.toMatchObject({ outcome: 'choose_model', provider: 'other' });
    expect(configStore.load()).toBeNull();
    await expect(selection.usePersonal({ provider: 'other', model: 'nope' })).rejects.toThrow(AgentModelNotFoundError);
    await expect(selection.usePersonal({ provider: 'other', model: 'other-1' })).resolves.toMatchObject({ outcome: 'used' });
  });
  it('refuses a provider without a sign-in there', async () => {
    const { selection } = setup({ entries: TWO, personal: ['acme'] });
    await expect(selection.usePersonal({ provider: 'other' })).rejects.toThrow(ValidationError);
  });
  it('counts an environment variable as part of it', async () => {
    const { selection } = setup({ environment: ['acme'] });
    await expect(selection.usePersonal({})).resolves.toMatchObject({ outcome: 'used' });
  });
  it('keeps a file the person named earlier, and other settings', async () => {
    const { selection, configStore } = setup({ personal: ['acme'] }, { ...CONFIG, thinking: 'high', auth: { mode: 'personal-pi', authPath: '/elsewhere/auth.json' } });
    await selection.usePersonal({});
    expect(configStore.require()).toMatchObject({ thinking: 'high', auth: { mode: 'personal-pi', authPath: '/elsewhere/auth.json' } });
  });
});

describe('going back to a separate sign-in', () => {
  it('uses one that is still saved, without asking for it again', async () => {
    const { selection, configStore, connection } = setup({ personal: ['acme'] }, { ...CONFIG, auth: { mode: 'personal-pi' } });
    connection.saved.add('acme');
    await expect(selection.useSeparate({})).resolves.toMatchObject({ outcome: 'used', check: { status: 'works' } });
    expect(configStore.require().auth).toEqual({ mode: 'managed' });
  });
  it('offers nothing when only an environment variable exists, because that one belongs to Pi', async () => {
    const { selection, configStore } = setup({ environment: ['acme'] }, { ...CONFIG, auth: { mode: 'personal-pi' } });
    await expect(selection.useSeparate({})).resolves.toMatchObject({ outcome: 'choose_provider', providers: [] });
    expect(configStore.require().auth).toEqual({ mode: 'personal-pi' });
  });
  it('survives a round trip without losing either side', async () => {
    const { selection, connection } = setup({ personal: ['acme'] }, CONFIG);
    connection.saved.add('acme');
    await selection.usePersonal({});
    await selection.useSeparate({});
    expect([connection.saved.has('acme'), connection.personal.has('acme')]).toEqual([true, true]);
  });
});
