import { afterEach, describe, expect, it } from 'vitest';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ensureAppDirectories, getAppPaths } from '../config/app-paths';
import { openDatabase } from '../db/client';
import { MIGRATIONS_FOLDER, migrateDatabase } from '../db/migrate';

const MIGRATION = '20261231023051_safeguards';
const TABLES = ['generation_attempt', 'verification_check', 'verification_finding'];
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

/** A database at the schema before this migration, with one attempt per old status and a check with a finding. */
function beforeSafeguards() {
  const root = mkdtempSync(path.join(tmpdir(), 'automate-safeguards-migrate-'));
  roots.push(root);
  const paths = getAppPaths(root);
  ensureAppDirectories(paths);
  const earlier = path.join(root, 'earlier');
  mkdirSync(earlier);
  for (const folder of readdirSync(MIGRATIONS_FOLDER).filter((name) => name < MIGRATION && statSync(path.join(MIGRATIONS_FOLDER, name)).isDirectory())) cpSync(path.join(MIGRATIONS_FOLDER, folder), path.join(earlier, folder), { recursive: true });
  const connection = openDatabase(paths);
  migrateDatabase(connection, earlier);
  const db = connection.client;
  db.exec("INSERT INTO task(name, description) VALUES ('t', 'd'); INSERT INTO execution(task_id, status) VALUES (1, 'completed'); INSERT INTO code_version(execution_id, attempt, dir_path) VALUES (1, 1, 'scripts/1');");
  const attempt = db.prepare('INSERT INTO generation_attempt(id, execution_id, code_version_id, attempt, call_id, status, refusal_reason, tests_total) VALUES (?, 1, ?, ?, ?, ?, ?, 3)');
  ['running', 'passed', 'failed', 'errored', 'timed_out', 'aborted', 'refused'].forEach((status, index) => attempt.run(index + 10, index === 0 ? 1 : null, index + 1, `call-${index}`, status, status === 'refused' ? 'attempt_limit' : null));
  db.prepare("INSERT INTO verification_run(execution_id, code_version_id, content_digest, runtime_fingerprint, runtime_detail) VALUES (1, 1, ?, ?, '{}')").run('a'.repeat(64), 'b'.repeat(64));
  db.exec("INSERT INTO verification_check(id, verification_run_id, check_key, status, is_blocking, summary) VALUES (20, 1, 'lint', 'failed', 1, 's')");
  db.exec("INSERT INTO verification_finding(check_id, rule_code, severity, message, is_blocking) VALUES (20, 'F401', 'low', 'm', 0)");
  return connection;
}

describe('FEAT-118 safeguards migration', () => {
  it('widens both checks and keeps every row, index, and foreign key', () => {
    const connection = beforeSafeguards();
    try {
      const db = connection.client;
      const snapshot = () => ({
        rows: TABLES.map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY id`).all()),
        indexes: db.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL AND tbl_name IN (${TABLES.map(() => '?').join(',')}) ORDER BY name`).all(...TABLES),
        keys: TABLES.map((table) => db.prepare(`PRAGMA foreign_key_list(${table})`).all()),
      });
      const attempt = "INSERT INTO generation_attempt(execution_id, attempt, status) VALUES (1, ?, ?)";
      const check = "INSERT INTO verification_check(verification_run_id, check_key, status, is_blocking, summary) VALUES (1, ?, 'passed', 1, 's')";
      expect(() => db.prepare(attempt).run(50, 'blocked')).toThrow(/CHECK/);
      expect(() => db.prepare(check).run('safeguard')).toThrow(/CHECK/);
      const before = snapshot();
      migrateDatabase(connection);
      expect(snapshot()).toEqual(before);
      migrateDatabase(connection);
      expect(snapshot()).toEqual(before);
      db.prepare(attempt).run(50, 'blocked');
      db.prepare(check).run('safeguard');
      expect(() => db.prepare(attempt).run(51, 'mystery')).toThrow(/CHECK/);
      expect(() => db.prepare(check).run('mystery')).toThrow(/CHECK/);
      expect(() => db.prepare(check).run('safeguard')).toThrow(/UNIQUE/);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      db.exec('DELETE FROM task WHERE id = 1');
      expect(TABLES.map((table) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get())).toEqual([{ n: 0 }, { n: 0 }, { n: 0 }]);
    } finally { connection.close(); }
  });
});
