import { describe, expect, it } from 'vitest';
import { AgentAuthUnavailableError, AgentSignInExpiredError, DEFAULT_AGENT_CONFIG, ERROR_CODES, type AgentConfig, type AgentEvent, type AgentRunResult, type ConnectionStatus } from '@automate/core';
import { FakeAgentProvider, ProviderReadiness, observeProvider } from '../../agent/index';

const CONFIG: AgentConfig = { ...DEFAULT_AGENT_CONFIG, provider: 'acme', model: 'acme-small' };
const AT = '2026-12-01T10:00:00.000Z';
const OPEN = { executionId: 'e1', sessionDir: '/s', cwd: '/w', model: { provider: 'acme', id: 'acme-small' }, auth: { mode: 'managed' }, systemPrompt: 'p' } as const;

function readiness(source: 'managed' | 'unavailable' = 'managed', config: AgentConfig | null = CONFIG) {
  const state = { source };
  return { state, value: new ProviderReadiness({ configStore: { load: () => config }, connection: { credentialSource: () => Promise.resolve(state.source) }, now: () => new Date(AT) }) };
}
/** Run one scripted session and return what was recorded. */
async function observed(outcome: AgentRunResult['outcome'], events: readonly AgentEvent[] = []): Promise<ConnectionStatus[]> {
  const recorded: ConnectionStatus[] = [];
  const session = await observeProvider(new FakeAgentProvider([{ events, result: { outcome, stopReason: 'stop', usage: { turns: 1 } } }]), { record: (status) => { recorded.push(status); } }).open(OPEN);
  await session.run('go').catch(() => undefined);
  await session.close();
  return recorded;
}
const failed = (code: string): AgentEvent => ({ type: 'failed', error: { code, message: 'x' }, at: AT });

describe('ProviderReadiness', () => {
  it('needs a choice and a credential', async () => {
    await expect(readiness('managed', null).value.current()).resolves.toMatchObject({ status: 'unconfigured' });
    await expect(readiness('unavailable').value.current()).resolves.toMatchObject({ status: 'unconfigured', problem: 'no_credential' });
    await expect(readiness('unavailable').value.assertConfigured()).rejects.toThrow(AgentAuthUnavailableError);
    await expect(readiness().value.assertConfigured()).resolves.toBeUndefined();
  });
  it('remembers an open problem with its time until something works or changes', async () => {
    const { value } = readiness();
    value.record('refused');
    await expect(value.current()).resolves.toEqual({ status: 'failing', problem: 'refused', checkedAt: AT });
    await expect(value.assertConfigured()).resolves.toBeUndefined();
    value.record('temporary');
    await expect(value.current()).resolves.toMatchObject({ status: 'failing' });
    value.record('works');
    await expect(value.current()).resolves.toMatchObject({ status: 'ready', problem: null });
    value.record('not_renewed');
    value.clear();
    await expect(value.current()).resolves.toEqual({ status: 'ready', problem: null, checkedAt: null });
  });
  it('asks again each time, so a credential that disappears or arrives counts at once', async () => {
    const { state, value } = readiness();
    value.record('works');
    state.source = 'unavailable';
    await expect(value.current()).resolves.toMatchObject({ status: 'unconfigured' });
    value.record('no_credential');
    state.source = 'managed';
    await expect(value.current()).resolves.toMatchObject({ status: 'ready' });
  });
});

describe('observeProvider', () => {
  it('records a run that worked', async () => {
    await expect(observed('completed')).resolves.toEqual(['works']);
  });
  it.each([
    [ERROR_CODES.AGENT_REQUEST_REFUSED, 'refused'], [ERROR_CODES.AGENT_PROVIDER_UNAVAILABLE, 'temporary'], [ERROR_CODES.AGENT_SIGN_IN_EXPIRED, 'not_renewed'],
  ])('records %s as %s', async (code, status) => {
    await expect(observed('failed', [failed(code)])).resolves.toEqual([status]);
  });
  it('says nothing about a failure with another cause, or a run that was stopped', async () => {
    await expect(observed('failed', [failed('SCRIPT_FAILED')])).resolves.toEqual([]);
    await expect(observed('aborted')).resolves.toEqual([]);
  });
  it('records why a session could not be opened, and still throws', async () => {
    const recorded: ConnectionStatus[] = [];
    const provider = observeProvider({ open: () => Promise.reject(new AgentSignInExpiredError()) }, { record: (status) => { recorded.push(status); } });
    await expect(provider.open(OPEN)).rejects.toThrow(AgentSignInExpiredError);
    expect(recorded).toEqual(['not_renewed']);
  });
});
