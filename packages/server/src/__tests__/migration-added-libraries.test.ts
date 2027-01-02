import { afterEach, describe, expect, it } from 'vitest';
import { AllowedLibraryRepository } from '../db/repositories/allowed-library-repository';
import { LibrarySetRepository, type NewLibrarySet } from '../db/repositories/library-set-repository';
import { createTempStore, type TempStore } from './support/ingestion-fixtures';

const stores: TempStore[] = [];
afterEach(() => stores.splice(0).forEach((store) => store.dispose()));
const DIGEST = 'a'.repeat(64);
const open = () => { const store = createTempStore('automate-added-libraries-'); stores.push(store); return store; };
const plan = (over: Partial<NewLibrarySet> = {}): NewLibrarySet => ({ digest: DIGEST, requested: ['yfinance'], pyproject: '[project]', lockText: 'version = 1', records: [], ...over });

describe('FEAT-123 added libraries', () => {
  it('keeps a set that anything still uses, and protects the one of a saved revision', () => {
    const { connection } = open();
    const db = connection.client;
    const set = new LibrarySetRepository(connection).save(plan());
    db.exec("INSERT INTO task(name, description) VALUES ('t', 'd'); INSERT INTO execution(task_id, status) VALUES (1, 'completed')");
    db.exec(`INSERT INTO code_version(execution_id, attempt, dir_path, library_set_id) VALUES (1, 1, 'scripts/1', ${set.id})`);
    expect(() => db.exec('DELETE FROM library_set')).toThrow(/FOREIGN KEY/);
    expect(() => db.exec('UPDATE code_version SET library_set_id = 99')).toThrow(/FOREIGN KEY/);
    db.exec('DELETE FROM task');
    db.exec("INSERT INTO task_template(name, description) VALUES ('saved', 'd')");
    db.prepare("INSERT INTO template_revision(template_id, revision_number, content_digest, entrypoint, summary, declared_inputs, declared_outputs, input_contract, contract_digest, runtime_fingerprint, runtime_detail, reads_wall_clock, library_set_id) VALUES (1, 1, ?, 'main.py', 's', '[]', '[]', '{}', ?, ?, '{}', 0, ?)").run(DIGEST, DIGEST, DIGEST, set.id);
    expect(() => db.exec('UPDATE template_revision SET library_set_id = NULL')).toThrow(/immutable/);
    expect(() => db.exec('DELETE FROM library_set')).toThrow(/FOREIGN KEY/);
    db.exec('DELETE FROM task_template; DELETE FROM library_set');
  });

  it('stores one row for a set, with the newest checks', () => {
    const sets = new LibrarySetRepository(open().connection);
    const first = sets.save(plan());
    const records = [{ name: 'yfinance', version: '1.9.0', requested: true, releasedAt: null, origin: null, firstReleasedAt: null, problems: [] }];
    expect(sets.save(plan({ records }))).toEqual({ ...first, records });
    expect(sets.getById(first.id)).toEqual({ ...first, records });
    expect(sets.save(plan({ digest: 'b'.repeat(64) })).id).not.toBe(first.id);
    expect(sets.getById(99)).toBeUndefined();
  });

  it('remembers one agreement for each library until it is removed', () => {
    const { connection } = open();
    let now = new Date('2027-01-01T00:00:00Z');
    const allowed = new AllowedLibraryRepository(connection, () => now);
    allowed.allow('yfinance', null);
    now = new Date('2027-01-02T00:00:00Z');
    allowed.allow('yfinance', 'github.com/ranaroussi/yfinance');
    allowed.allow('acme', null);
    expect(allowed.list()).toEqual([expect.objectContaining({ name: 'acme' }), expect.objectContaining({ name: 'yfinance', origin: 'github.com/ranaroussi/yfinance', allowedAt: now })]);
    expect(allowed.find('yfinance')?.origin).toBe('github.com/ranaroussi/yfinance');
    expect([allowed.remove('yfinance'), allowed.remove('yfinance'), allowed.find('yfinance')]).toEqual([true, false, undefined]);
  });
});
