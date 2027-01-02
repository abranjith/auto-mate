import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { MIGRATIONS_FOLDER, migrateDatabase } from '../db/migrate';
import { databaseBefore } from './support/earlier-database';

const MIGRATION = '20261231195714_manual_time';
const TABLES = ['task_template', 'template_revision', 'template_revision_file', 'execution_reuse'];

it('adds the time by hand without rebuilding the saved-task table or losing a row', () => {
  const database = databaseBefore(MIGRATION);
  try {
    const db = database.connection.client; const digest = 'a'.repeat(64);
    db.exec(`INSERT INTO task(name, description) VALUES ('t', 'd'); INSERT INTO execution(task_id, status) VALUES (1, 'completed');
      INSERT INTO task_template(name, description) VALUES ('Monthly', 'd');
      INSERT INTO template_revision(template_id, revision_number, source_execution_id, content_digest, entrypoint, summary, declared_inputs, declared_outputs, input_contract, contract_digest, runtime_fingerprint, runtime_detail, reads_wall_clock) VALUES (1, 1, 1, '${digest}', 'main.py', 's', '[]', '[]', '{}', '${digest}', '${digest}', '{}', 0);
      INSERT INTO template_revision_file(revision_id, path, role, content, byte_size, sha256) VALUES (1, 'main.py', 'script', 'x', 1, '${digest}');
      INSERT INTO execution_reuse(execution_id, kind, template_id, template_revision_id, template_name, revision_number, revision_digest) VALUES (1, 'run', 1, 1, 'Monthly', 1, '${digest}');`);
    const read = () => TABLES.map((table) => db.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[]);
    const before = read();
    migrateDatabase(database.connection);
    const [templates, ...others] = read();
    expect(templates).toEqual([{ ...before[0]![0], manual_minutes: null, edited_description: null }]);
    const [revision, ...copies] = before.slice(1);
    expect(others).toEqual([[{ ...revision![0], declared_settings: null, restored_from_revision_number: null, access_reasons: null, library_set_id: null }], ...copies]);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  } finally { database.dispose(); }
  expect(readFileSync(path.join(MIGRATIONS_FOLDER, MIGRATION, 'migration.sql'), 'utf8').trim()).toBe('ALTER TABLE `task_template` ADD `manual_minutes` integer;');
});
