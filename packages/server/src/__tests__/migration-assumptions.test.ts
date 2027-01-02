import { afterEach, describe, expect, it } from 'vitest';
import { migrateDatabase } from '../db/migrate';
import { databaseBefore } from './support/earlier-database';

const opened: { dispose(): void }[] = [];
afterEach(() => opened.splice(0).forEach((database) => database.dispose()));

const INSERT_REVISION = "INSERT INTO template_revision(template_id, revision_number, content_digest, entrypoint, summary, declared_inputs, declared_outputs, input_contract, contract_digest, runtime_fingerprint, runtime_detail, reads_wall_clock) VALUES (1, 1, ?, 'main.py', 'summary', '[]', '[]', '{}', ?, ?, '{}', 0)";

describe('FEAT-117 assumptions migration', () => {
  it('keeps existing versions and revisions with NULL, and protects a revision\'s assumptions', () => {
    const database = databaseBefore('20261231150621_assumptions');
    opened.push(database);
    const db = database.connection.client;
    db.exec("INSERT INTO task(name, description) VALUES ('t', 'd'); INSERT INTO execution(task_id, status) VALUES (1, 'completed'); INSERT INTO code_version(execution_id, attempt, dir_path) VALUES (1, 1, 'scripts/1'); INSERT INTO task_template(name, description) VALUES ('Saved', 'd');");
    db.prepare(INSERT_REVISION).run('a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64));
    const before = [db.prepare('SELECT * FROM code_version').get(), db.prepare('SELECT * FROM template_revision').get()];
    migrateDatabase(database.connection);
    expect([db.prepare('SELECT * FROM code_version').get(), db.prepare('SELECT * FROM template_revision').get()]).toEqual([{ ...before[0], assumptions: null, declared_settings: null, access: null, access_rules_version: null, access_reasons: null, library_set_id: null }, { ...before[1], assumptions: null, declared_settings: null, restored_from_revision_number: null, access_reasons: null, library_set_id: null }]);
    expect(() => db.exec("UPDATE template_revision SET assumptions = '[]' WHERE id = 1")).toThrow(/immutable/);
    db.exec("UPDATE code_version SET assumptions = '[]' WHERE id = 1");
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });
});
