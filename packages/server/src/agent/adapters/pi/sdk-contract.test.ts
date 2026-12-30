/**
 * What the adapter relies on in the installed Pi SDK (FEAT-114 TASK-011).
 *
 * Every other adapter test replaces the SDK with a stub, so an upgrade that
 * changes tool exposure, defaults, validation, or file formats would pass
 * unnoticed. These run the real SDK in a temporary data root with a dummy key.
 * The model's replies are scripted in memory, and `fetch` fails the test if used.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createAgentSession, type AgentSession as SdkSession } from '@earendil-works/pi-coding-agent';
import { AgentModelNotFoundError, type AgentEvent, type AgentToolDefinition } from '@automate/core';
import pino from 'pino';
import { createClarificationTool } from '../../../disclosure/clarification-tool';
import { GenerationTools } from '../../../generation/generation-tools';
import { createPiEnvironment, disposeRuntime } from './environment';
import { PiAgentProvider, type PiSessionFactory } from './provider';

const PROVIDER = 'local-test';
const MODEL = 'scripted-model';
const temporary: string[] = [];
const fetchSpy = vi.spyOn(globalThis, 'fetch');

beforeEach(() => { fetchSpy.mockReset().mockRejectedValue(new Error('network access is forbidden in this test')); });
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  temporary.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

/** A data root whose Pi files are written exactly as 0.87.1 wrote them. */
function dataRoot() {
  const root = mkdtempSync(path.join(tmpdir(), 'automate-sdk-'));
  temporary.push(root);
  const piDir = path.join(root, 'pi');
  mkdirSync(piDir, { recursive: true });
  const write = (name: string, value: unknown) => writeFileSync(path.join(piDir, name), JSON.stringify(value, null, 2));
  write('auth.json', { [PROVIDER]: { type: 'api_key', key: 'dummy-key' } });
  write('models.json', { providers: { [PROVIDER]: { baseUrl: 'http://127.0.0.1:9/v1', api: 'openai-completions', apiKey: 'dummy-key', models: [{ id: MODEL }] } } });
  write('models-store.json', {});
  return { root, piDir, authPath: path.join(piDir, 'auth.json'), modelsPath: path.join(piDir, 'models.json'), sessionStagingDir: path.join(piDir, 'sessions') };
}

type ToolCall = { name: string; arguments: Record<string, unknown> };

/** One scripted assistant reply, in the shape Pi's agent loop reads from a provider. */
function reply(calls: readonly ToolCall[]) {
  const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
  const content = calls.length > 0 ? calls.map((call, index) => ({ type: 'toolCall', id: `call-${index}`, ...call })) : [{ type: 'text', text: 'Done.' }];
  const stopReason = calls.length > 0 ? 'toolUse' : 'stop';
  const message = { role: 'assistant', content, api: 'openai-completions', provider: PROVIDER, model: MODEL, usage, stopReason, timestamp: Date.now() };
  return {
    async *[Symbol.asyncIterator]() { yield { type: 'start', partial: message }; yield { type: 'done', reason: stopReason, message }; },
    result: () => Promise.resolve(message),
  };
}

/** Open a session through the adapter with the real SDK behind it; `calls` is what the scripted model asks for. */
async function openReal(options: { tools?: readonly AgentToolDefinition[]; calls?: readonly ToolCall[]; model?: string } = {}) {
  const paths = dataRoot();
  let sdk: SdkSession | undefined;
  const createSession: PiSessionFactory = async (sessionOptions) => {
    const created = await createAgentSession(sessionOptions);
    sdk = created.session;
    const replies = [options.calls ?? [], []];
    sdk.agent.streamFunction = (() => reply(replies.shift() ?? [])) as unknown as typeof sdk.agent.streamFunction;
    return created;
  };
  const provider = new PiAgentProvider({ ...paths, resolveAuthPath: () => paths.authPath, logger: pino({ level: 'silent' }), createSession });
  const session = await provider.open({
    executionId: '1', sessionDir: path.join(paths.root, 'agent-sessions', '1'), cwd: paths.root,
    model: { provider: PROVIDER, id: options.model ?? MODEL }, auth: { mode: 'managed' }, systemPrompt: 'The Auto-Mate system prompt.',
    ...(options.tools ? { customTools: options.tools } : {}),
  });
  return { session, sdk: sdk! };
}

/** The five tools a real run registers, with `execute` replaced so only the schemas are under test. */
function applicationTools() {
  const executed: { tool: string; args: unknown }[] = [];
  const real = [...new GenerationTools({} as never).all(), createClarificationTool({} as never) as AgentToolDefinition];
  const tools = real.map((tool): AgentToolDefinition => ({ ...tool, execute: (args) => { executed.push({ tool: tool.name, args }); return Promise.resolve({ ok: true }); } }));
  return { tools, executed };
}

const VALID: Record<string, Record<string, unknown>> = {
  write_script: { path: 'main.py', content: 'print(1)' },
  write_test: { path: 'test_main.py', content: 'def test_a(): pass' },
  run_tests: {},
  finalize_script: { entrypoint: 'main.py', summary: 'Adds numbers.', declaredInputs: [{ fileRole: 'a.csv', requiredColumns: [{ name: 'amount', type: 'decimal' }] }], declaredOutputs: [{ filename: 'out.csv', type: 'csv', title: 'Out', description: 'Totals' }] },
  request_clarification: { questions: [{ question: 'Which?', rationale: 'It matters.', impact: 'meaning', proposedDefault: 'first' }] },
};

describe('the installed Pi SDK', () => {
  it('exposes exactly the custom tools a session was opened with', async () => {
    const tools = applicationTools().tools.slice(0, 2);
    const { session, sdk } = await openReal({ tools });
    expect(sdk.getActiveToolNames()).toEqual(['write_script', 'write_test']);
    expect(sdk.getCallableToolNames()).toEqual(['write_script', 'write_test']);
    await session.close();
  });

  it('exposes no tool at all when none was given', async () => {
    const { session, sdk } = await openReal();
    expect(sdk.getActiveToolNames()).toEqual([]);
    expect(sdk.getCallableToolNames()).toEqual([]);
    await session.close();
  });

  it('keeps cache warming and analytics off, and loads no built-in extension', async () => {
    const { session, sdk } = await openReal();
    expect(sdk.settingsManager.getCacheWarmingMode()).toBe('off');
    expect(sdk.settingsManager.getEnableAnalytics()).toBe(false);
    expect(sdk.resourceLoader.getExtensions().extensions).toEqual([]);
    await session.close();
  });

  it('accepts a valid call to each application tool', async () => {
    const { tools, executed } = applicationTools();
    const calls = tools.map(({ name }) => ({ name, arguments: VALID[name]! }));
    const { session } = await openReal({ tools, calls });
    await expect(session.run('go')).resolves.toMatchObject({ outcome: 'completed' });
    expect(executed).toEqual(calls.map((call) => ({ tool: call.name, args: call.arguments })));
    expect(executed).toHaveLength(5);
    await session.close();
  });

  it('rejects a call that misses a required field, without running the tool', async () => {
    const { tools, executed } = applicationTools();
    // run_tests takes no arguments, so it has no field to miss.
    const calls = tools.filter(({ name }) => name !== 'run_tests').map(({ name }) => ({ name, arguments: Object.fromEntries(Object.entries(VALID[name]!).slice(1)) }));
    const { session } = await openReal({ tools, calls });
    const events: AgentEvent[] = [];
    session.subscribe((event) => events.push(event));
    await session.run('go');
    expect(executed).toEqual([]);
    const finished = events.filter((event) => event.type === 'tool_finished');
    expect(finished.map((event) => [event.tool, event.isError])).toEqual(calls.map(({ name }) => [name, true]));
    await session.close();
  });

  it('reads auth.json, models.json, and models-store.json written by 0.87.1', async () => {
    const paths = dataRoot();
    const environment = await createPiEnvironment({ ...paths, cwd: paths.root, systemPrompt: 'prompt', provider: PROVIDER, auth: { mode: 'managed' } });
    expect(environment.authSource).toBe('managed');
    expect(environment.modelRuntime.getModel(PROVIDER, MODEL)?.id).toBe(MODEL);
    await disposeRuntime(environment.modelRuntime, (cause) => { throw cause; });
  });

  it('reports an unknown model with suggestions before anything is sent', async () => {
    await expect(openReal({ model: 'retired-model' })).rejects.toThrow(AgentModelNotFoundError);
    await expect(openReal({ model: 'retired-model' })).rejects.toThrow(new RegExp(MODEL));
  });

  it('writes the session log where the adapter reports it', async () => {
    const { session } = await openReal();
    await session.run('go');
    await session.close();
    expect(existsSync(session.logPath)).toBe(true);
  });
});
