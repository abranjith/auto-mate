import { describe, expect, it } from 'vitest';
import type { AccessEntry } from '@automate/core';
import { RememberingSafeguard, digestOf, type AccessStore } from '../../safeguard/index';
import { FakeSafeguard, blockText, type FakeSafeguardScript } from '../../safeguard/testing/fake-safeguard';

const ENTRY: AccessEntry = { kind: 'website', target: 'api.example.com', actions: ['gets'], places: [] };
const FILES = [{ path: 'main.py', content: 'x = 1\n' }, { path: 'lib/helper.py', content: 'y = 1\n' }];
const signal = () => new AbortController().signal;

/** Answers kept by digest and rules version, as the code versions keep them. */
class MemoryStore implements AccessStore {
  readonly kept = new Map<string, readonly AccessEntry[]>();
  findAccess(digest: string, rules: number) { return this.kept.get(`${digest}:${rules}`) ?? null; }
  recordAccess(digest: string, rules: number, access: readonly AccessEntry[]) { this.kept.set(`${digest}:${rules}`, access); }
}
function remembering(script: FakeSafeguardScript = () => ({ access: [ENTRY] }), store = new MemoryStore(), rules = 1) {
  const inner = new FakeSafeguard(script);
  return { inner, store, safeguard: new RememberingSafeguard(inner, store, rules) };
}

describe('RememberingSafeguard', () => {
  it('reads the same files once, in any order, and gives the same answer', async () => {
    const { inner, safeguard } = remembering();
    const first = await safeguard.check(FILES, signal());
    expect(await safeguard.check([...FILES].reverse(), signal())).toEqual(first);
    expect(first).toEqual({ status: 'checked', findings: [], overflow: 0, access: [ENTRY] });
    expect(inner.calls).toHaveLength(1);
  });

  it('answers from the store after a restart', async () => {
    const { store, safeguard } = remembering();
    await safeguard.check(FILES, signal());
    const later = remembering(undefined, store);
    expect(await later.safeguard.check(FILES, signal())).toMatchObject({ access: [ENTRY] });
    expect(later.inner.calls).toHaveLength(0);
  });

  it.each([
    ['a changed byte', [{ ...FILES[0]!, content: 'x = 2\n' }, FILES[1]!]],
    ['another Python file', [...FILES, { path: 'extra.py', content: '' }]],
    ['a renamed file', [{ ...FILES[0]!, path: 'other.py' }, FILES[1]!]],
  ])('reads again after %s', async (_name, files) => {
    const { inner, safeguard } = remembering();
    await safeguard.check(FILES, signal());
    await safeguard.check(files, signal());
    expect(inner.calls).toHaveLength(2);
  });

  it('reads again under new rules', async () => {
    const { store, safeguard } = remembering();
    await safeguard.check(FILES, signal());
    const later = remembering(undefined, store, 2);
    await later.safeguard.check(FILES, signal());
    expect(later.inner.calls).toHaveLength(1);
  });

  it('never remembers a finding, a check that failed, or one that was stopped', async () => {
    const refused = remembering(blockText('x = 1'));
    for (let round = 0; round < 2; round += 1) expect(await refused.safeguard.check(FILES, signal())).toMatchObject({ findings: [{ path: 'main.py' }] });
    expect([refused.inner.calls.length, refused.store.kept.size]).toEqual([2, 0]);
    const failed = remembering(() => ({ error: new Error('no answer') }));
    await expect(failed.safeguard.check(FILES, signal())).rejects.toThrow('no answer');
    expect(await failed.safeguard.check(FILES, AbortSignal.abort())).toEqual({ status: 'aborted' });
    expect([failed.inner.calls.length, failed.store.kept.size]).toEqual([1, 0]);
  });

  it('uses the digest a stored version has', () => {
    expect(digestOf(FILES)).toMatch(/^[0-9a-f]{64}$/);
    expect(digestOf(FILES)).not.toBe(digestOf([FILES[0]!]));
  });
});
