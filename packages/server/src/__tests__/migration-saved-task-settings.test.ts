import { afterEach, describe, expect, it } from 'vitest';
import { migrateDatabase } from '../db/migrate';
import { databaseBefore } from './support/earlier-database';

const opened: { dispose(): void }[] = [];
afterEach(() => opened.splice(0).forEach((database) => database.dispose()));

const INSERT_REVISION = "INSERT INTO template_revision(template_id, revision_number, content_digest, entrypoint, summary, declared_inputs, declared_outputs, input_contract, contract_digest, runtime_fingerprint, runtime_detail, reads_wall_clock) VALUES (1, 1, ?, 'main.py', 'summary', '[]', '[]', '{}', ?, ?, '{}', 0)";
const NEW_COLUMNS = { code_version: { declared_settings: null, access: null, access_rules_version: null, access_reasons: null, library_set_id: null }, execution: { setting_values: null }, task_template: { edited_description: null }, template_revision: { declared_settings: null, restored_from_revision_number: null, access_reasons: null, library_set_id: null } };

describe('FEAT-121 saved-task settings migration', () => {
  it('keeps every existing row, adds only empty columns, and protects the revision\'s new ones', () => {
    const database = databaseBefore('20261231231902_saved_task_settings');
    opened.push(database);
    const db = database.connection.client;
    db.exec("INSERT INTO task(name, description) VALUES ('t', 'd'); INSERT INTO execution(task_id, status) VALUES (1, 'completed'); INSERT INTO code_version(execution_id, attempt, dir_path) VALUES (1, 1, 'scripts/1'); INSERT INTO task_template(name, description, manual_minutes) VALUES ('Saved', 'd', 90);");
    db.prepare(INSERT_REVISION).run('a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64));
    const read = () => Object.fromEntries(Object.keys(NEW_COLUMNS).map((table) => [table, db.prepare(`SELECT * FROM ${table}`).all()]));
    const tables = () => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'mini_app%' AND name NOT IN ('template_approval', 'library_set', 'allowed_library') ORDER BY name").all();
    const before = read(), tablesBefore = tables();
    migrateDatabase(database.connection);
    expect(read()).toEqual(Object.fromEntries(Object.entries(NEW_COLUMNS).map(([table, added]) => [table, before[table]!.map((row) => ({ ...row, ...added }))])));
    expect(tables()).toEqual(tablesBefore);
    for (const change of ["declared_settings = '[]'", 'restored_from_revision_number = 1']) expect(() => db.exec(`UPDATE template_revision SET ${change} WHERE id = 1`), change).toThrow(/immutable/);
    db.exec("UPDATE task_template SET edited_description = 'mine' WHERE id = 1");
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });
});
