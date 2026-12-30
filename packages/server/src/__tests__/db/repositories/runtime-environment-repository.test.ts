import { afterEach, describe, expect, it } from 'vitest';
import { RuntimeEnvironmentRepository, type RuntimeScope } from '../../../db/repositories/runtime-environment-repository';
import { createTempStore, type TempStore } from '../../support/ingestion-fixtures';

const stores: TempStore[] = [];
afterEach(() => stores.splice(0).forEach((store) => store.dispose()));
const scope: RuntimeScope = { kind: 'script', specDigest: 's'.repeat(64), lockDigest: 'l'.repeat(64), pythonVersion: '3.14.6', uvVersion: 'uv 0.11.32', platform: 'win32', arch: 'x64' };

describe('RuntimeEnvironmentRepository', () => {
  it('reuses a scope, retains old lock rows, and reads ready state', () => {
    const store = createTempStore('automate-runtime-repo-');
    stores.push(store);
    const repo = new RuntimeEnvironmentRepository(store.connection);
    const first = repo.open(scope);
    expect(first).toMatchObject({ status: 'preparing', fingerprint: null });
    const ready = repo.settleReady(first.id, { fingerprint: 'f'.repeat(64), packages: [{ name: 'pytest', version: '9.1.1' }], launcherDigest: 'a'.repeat(64), durationMs: 42 });
    expect(ready.preparedAt).toBeInstanceOf(Date);
    expect(JSON.parse(ready.packageJson!)).toEqual([{ name: 'pytest', version: '9.1.1' }]);
    expect(repo.getReady('script')?.id).toBe(first.id);
    expect(repo.getReady('verify')).toBeUndefined();
    expect(repo.findByFingerprint('f'.repeat(64))?.id).toBe(first.id);
    expect(repo.open(scope).id).toBe(first.id);
    const second = repo.open({ ...scope, lockDigest: 'b'.repeat(64) });
    expect(second.id).not.toBe(first.id);
    expect(repo.findByScope(scope)?.id).toBe(first.id);
    expect((store.connection.client.prepare('SELECT count(*) AS n FROM runtime_environment').get() as { n: number }).n).toBe(2);
  });

  describe('getReady', () => {
    const result = (fingerprint: string) => ({ fingerprint: fingerprint.repeat(64), packages: [], launcherDigest: null, durationMs: 1 });
    /** A repository whose clock the test moves by hand. */
    function clocked() {
      const store = createTempStore('automate-runtime-repo-');
      stores.push(store);
      const clock = { now: new Date('2026-01-01T00:00:10Z') };
      return { clock, repo: new RuntimeEnvironmentRepository(store.connection, () => clock.now) };
    }

    it('returns the later preparation even when it has the lower id', () => {
      const { clock, repo } = clocked();
      const older = repo.open(scope);
      const newer = repo.open({ ...scope, lockDigest: 'b'.repeat(64) });
      repo.settleReady(newer.id, result('b'));
      clock.now = new Date('2026-01-01T00:00:11Z');
      repo.settleReady(older.id, result('a'));
      expect(older.id).toBeLessThan(newer.id);
      expect(repo.getReady('script')?.id).toBe(older.id);
    });

    it('returns the higher id when two preparations finished in the same second', () => {
      const { repo } = clocked();
      const first = repo.open(scope);
      const second = repo.open({ ...scope, lockDigest: 'b'.repeat(64) });
      repo.settleReady(first.id, result('a'));
      repo.settleReady(second.id, result('b'));
      expect(repo.getReady('script')?.id).toBe(second.id);
    });

    it('never lets a newer failed or preparing row, or the other kind, hide a ready one', () => {
      const { clock, repo } = clocked();
      const ready = repo.open(scope);
      repo.settleReady(ready.id, result('a'));
      const verify = repo.open({ ...scope, kind: 'verify' });
      clock.now = new Date('2026-01-01T00:00:20Z');
      repo.settleReady(verify.id, result('c'));
      repo.settleFailed(repo.open({ ...scope, lockDigest: 'b'.repeat(64) }).id, 'The lock was rejected.');
      repo.open({ ...scope, lockDigest: 'd'.repeat(64) });
      expect(repo.getReady('script')?.id).toBe(ready.id);
      expect(repo.getReady('verify')?.id).toBe(verify.id);
    });
  });

  it('enforces readiness and settledness as database facts', () => {
    const store = createTempStore('automate-runtime-repo-');
    stores.push(store);
    const repo = new RuntimeEnvironmentRepository(store.connection);
    const row = repo.open(scope);
    expect(() => store.connection.client.prepare("UPDATE runtime_environment SET status='ready' WHERE id=?").run(row.id)).toThrow();
    expect(() => store.connection.client.prepare("UPDATE runtime_environment SET status='failed', prepared_at=1, fingerprint='f' WHERE id=?").run(row.id)).toThrow();
    repo.settleFailed(row.id, 'The lock was rejected.');
    expect(repo.findByScope(scope)).toMatchObject({ status: 'failed', failureReason: 'The lock was rejected.' });
  });
});
