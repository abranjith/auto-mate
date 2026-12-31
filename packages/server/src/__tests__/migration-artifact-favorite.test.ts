import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { MIGRATIONS_FOLDER, migrateDatabase } from '../db/migrate';
import { databaseBefore } from './support/earlier-database';
import { homeRows } from './support/home-rows';

const MIGRATION = '20261231225530_artifact_favorite';

it('adds the mark to every earlier output, off, without rebuilding the table or losing a row', () => {
  const database = databaseBefore(MIGRATION);
  try {
    const db = database.connection.client; const rows = homeRows(database.connection);
    const task = rows.task('Monthly'); const run = rows.run(task, 'completed');
    rows.file(task, run, 'a.csv'); rows.file(task, run, 'b.csv', false);
    const read = () => db.prepare('SELECT * FROM artifact ORDER BY id').all() as Record<string, unknown>[];
    const before = read();
    expect(before).toHaveLength(2);
    migrateDatabase(database.connection);
    const after = read();
    expect(after).toEqual(before.map((row) => ({ ...row, favorite: 0 })));
    migrateDatabase(database.connection);
    expect(read()).toEqual(after);
  } finally { database.dispose(); }
  expect(readFileSync(path.join(MIGRATIONS_FOLDER, MIGRATION, 'migration.sql'), 'utf8').trim()).toBe('ALTER TABLE `artifact` ADD `favorite` integer DEFAULT false NOT NULL;');
});
