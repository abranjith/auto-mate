import { afterEach, describe, expect, it } from 'vitest';
import { migrateDatabase } from '../db/migrate';
import { databaseBefore } from './support/earlier-database';
import { homeRows } from './support/home-rows';

const opened: { dispose(): void }[] = [];
afterEach(() => opened.splice(0).forEach((database) => database.dispose()));
const VERSION = "INSERT INTO mini_app_version(app_id, version_number, html, sha256, byte_size, summary, source_execution_id) VALUES (1, ?, '<!doctype html>', ?, 15, 's', ?)";

describe('FEAT-125 mini apps migration', () => {
  it('keeps every earlier row, and applies once', () => {
    const database = databaseBefore('20270101045807_mini_apps'); opened.push(database);
    const db = database.connection.client; const rows = homeRows(database.connection);
    const run = rows.run(rows.task('Monthly'), 'completed'); rows.reuse(run, rows.saved('Saved'));
    const read = () => ['task', 'execution', 'task_template', 'execution_reuse'].map((table) => db.prepare(`SELECT * FROM ${table}`).all());
    const before = read();
    migrateDatabase(database.connection); migrateDatabase(database.connection);
    expect(read()).toEqual(before);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('lets a version lose its source run, and nothing else', () => {
    const database = databaseBefore('20270101045807_mini_apps'); opened.push(database);
    const db = database.connection.client; const rows = homeRows(database.connection);
    const run = rows.run(rows.task('Monthly'), 'completed'); migrateDatabase(database.connection);
    db.exec("INSERT INTO mini_app(name) VALUES ('Tips')");
    db.prepare(VERSION).run(1, 'a'.repeat(64), run);
    for (const change of ["html = 'x'", 'version_number = 2', "sha256 = 'b'", 'byte_size = 1', "summary = 'x'", 'app_id = 2', 'restored_from_version_number = 1', 'created_at = 1', 'source_execution_id = 1']) expect(() => db.exec(`UPDATE mini_app_version SET ${change}`), change).toThrow(/immutable/);
    db.exec('DELETE FROM task');
    expect(db.prepare('SELECT version_number n, source_execution_id source FROM mini_app_version').all()).toEqual([{ n: 1, source: null }]);
  });

  it('refuses rows that break a rule', () => {
    const database = databaseBefore('20270101045807_mini_apps'); opened.push(database);
    const db = database.connection.client; const rows = homeRows(database.connection);
    const run = rows.run(rows.task('Monthly'), 'completed'); migrateDatabase(database.connection);
    for (const name of ["'  '", `'${'n'.repeat(81)}'`]) expect(() => db.exec(`INSERT INTO mini_app(name) VALUES (${name})`)).toThrow(/CHECK/);
    db.exec("INSERT INTO mini_app(name) VALUES ('Tips')"); db.prepare(VERSION).run(1, 'a'.repeat(64), run);
    expect(() => db.prepare(VERSION).run(1, 'a'.repeat(64), null)).toThrow(/UNIQUE/);
    expect(() => db.prepare(VERSION).run(2, 'a'.repeat(64), run)).toThrow(/UNIQUE/);
    expect(() => db.prepare(VERSION).run(2, 'short', null)).toThrow(/CHECK/);
    const candidate = (attempt: number, status: string, check: string, checkedAt: number | null) => db.prepare("INSERT INTO mini_app_candidate(execution_id, attempt, status, name, summary, html, sha256, byte_size, problems, open_check, checked_at) VALUES (?, ?, ?, 'n', 's', '', ?, 0, '[]', ?, ?)").run(run, attempt, status, 'a'.repeat(64), check, checkedAt);
    candidate(1, 'passed', 'pending', null);
    expect(() => candidate(2, 'passed', 'pending', null)).toThrow(/UNIQUE/);
    expect(() => candidate(1, 'refused', 'pending', null)).toThrow(/UNIQUE/);
    expect(() => candidate(2, 'refused', 'passed', 1)).toThrow(/CHECK/);
    expect(() => candidate(2, 'refused', 'pending', 1)).toThrow(/CHECK/);
    expect(() => db.exec('INSERT INTO mini_app_data(app_id, byte_size, revision) VALUES (1, 0, 0)')).toThrow(/CHECK/);
  });
});
