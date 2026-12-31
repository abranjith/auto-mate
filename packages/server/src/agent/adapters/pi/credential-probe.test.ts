import { describe, expect, it } from 'vitest';
import { describeProviders } from './credential-probe';

type Runtime = Parameters<typeof describeProviders>[0];

/** A runtime stub returning fixed providers, models, and credential statuses. */
function runtime(spec: {
  providers?: { id: string; name: string; auth?: object }[];
  models?: Record<string, { id: string; name?: string }[]>;
  status?: Record<string, { configured: boolean; source?: string; label?: string }>;
  throwOn?: 'providers' | 'models' | 'status';
}): Runtime {
  const fail = (what: string) => { if (spec.throwOn === what) throw new Error(`${what} unreadable`); };
  const providers = spec.providers ?? [{ id: 'b', name: 'Beta' }, { id: 'a', name: 'Alpha' }];
  return {
    getProviders: () => { fail('providers'); return providers.map((provider) => ({ auth: { apiKey: { name: 'Key', login: () => undefined } }, ...provider })); },
    getModels: (id: string) => { fail('models'); return spec.models?.[id] ?? [{ id: `${id}-model` }]; },
    getProviderAuthStatus: (id: string) => { fail('status'); return spec.status?.[id] ?? { configured: false }; },
  } as unknown as Runtime;
}
const ids = (entries: readonly { id: string }[]) => entries.map(({ id }) => id);
const status = { b: { configured: true, source: 'stored' } };

describe('describeProviders', () => {
  it('puts providers with a credential first and sorts the rest by name', () => {
    expect(ids(describeProviders(runtime({}), 'managed', null, null))).toEqual(['a', 'b']);
    expect(ids(describeProviders(runtime({ status }), 'managed', null, null))).toEqual(['b', 'a']);
  });
  it('labels a stored credential by whose store is open', () => {
    expect(describeProviders(runtime({ status }), 'managed', null, null)[0]?.credentialSource).toBe('managed');
    expect(describeProviders(runtime({ status }), 'personal-pi', null, null)[0]?.credentialSource).toBe('personal-pi');
  });
  it('names the environment variable, and only for that source', () => {
    const environment = describeProviders(runtime({ status: { a: { configured: true, source: 'environment', label: 'ALPHA_VARIABLE' } } }), 'managed', null, null);
    expect(environment[0]).toMatchObject({ credentialSource: 'environment', credentialLabel: 'ALPHA_VARIABLE' });
    expect(environment[1]).not.toHaveProperty('credentialLabel');
    expect(describeProviders(runtime({ status: { b: { configured: true, source: 'stored', label: 'x' } } }), 'managed', null, null)[0]).not.toHaveProperty('credentialLabel');
  });
  it('counts a stored credential that does not resolve as unavailable', () => {
    expect(describeProviders(runtime({ status: { a: { configured: false, source: 'stored' } } }), 'managed', null, null)[0]).toMatchObject({ credentialAvailable: false, credentialSource: 'unavailable' });
  });
  it('leaves out a method Pi has no sign-in for, and falls back to the account name', () => {
    const providers = [{ id: 'a', name: 'Alpha', auth: { apiKey: { name: 'Key' }, oauth: { name: 'Alpha account' } } }];
    expect(describeProviders(runtime({ providers }), 'managed', null, null)[0]?.signIn).toEqual([{ method: 'oauth', label: 'Alpha account' }]);
  });
  it("uses Pi's model names, or the id where there is none", () => {
    const [entry] = describeProviders(runtime({ models: { a: [{ id: 'one', name: 'Model One' }, { id: 'two' }], b: [] } }), 'managed', null, null);
    expect(entry?.models).toEqual([{ id: 'one', label: 'Model One' }, { id: 'two', label: 'two' }]);
  });
  it('leaves out a provider without models, but keeps one whose list cannot be read', () => {
    expect(ids(describeProviders(runtime({ models: { a: [] } }), 'managed', null, null))).toEqual(['b']);
    const unreadable = describeProviders(runtime({ throwOn: 'models' }), 'managed', null, null);
    expect(unreadable.map(({ models }) => models)).toEqual([[], []]);
  });
  it('degrades to unavailable or empty instead of throwing', () => {
    expect(describeProviders(runtime({ throwOn: 'status' }), 'managed', null, null).map(({ credentialSource }) => credentialSource)).toEqual(['unavailable', 'unavailable']);
    expect(describeProviders(runtime({ throwOn: 'providers' }), 'managed', null, null)).toEqual([]);
  });
  it('suggests a model only for a provider that can be used', () => {
    const starting = { provider: 'b', model: 'b-model' };
    expect(describeProviders(runtime({ status }), 'managed', null, starting)[0]?.suggestedModel).toBe('b-model');
    expect(describeProviders(runtime({}), 'managed', null, starting).map(({ suggestedModel }) => suggestedModel)).toEqual([null, null]);
  });
});
