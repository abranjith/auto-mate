import { afterEach, describe, expect, it } from 'vitest';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ensureAppDirectories, getAppPaths } from '../config/app-paths';
import { openDatabase } from '../db/client';
import { MIGRATIONS_FOLDER, migrateDatabase } from '../db/migrate';

const MIGRATION = '20270101183729_approved_access';
const DIGEST = 'a'.repeat(64);
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

/** A database at the schema before this migration, with an approved run, a cancelled one, and a saved task. */
function beforeApprovedAccess() {
  const root = mkdtempSync(path.join(tmpdir(), 'automate-approved-access-'));
  roots.push(root);
  const paths = getAppPaths(root);
  ensureAppDirectories(paths);
  const earlier = path.join(root, 'earlier');
  mkdirSync(earlier);
  for (const folder of readdirSync(MIGRATIONS_FOLDER).filter((name) => name < MIGRATION && statSync(path.join(MIGRATIONS_FOLDER, name)).isDirectory())) cpSync(path.join(MIGRATIONS_FOLDER, folder), path.join(earlier, folder), { recursive: true });
  const connection = openDatabase(paths);
  migrateDatabase(connection, earlier);
  const db = connection.client;
  db.exec("INSERT INTO task(name, description) VALUES ('t', 'd'); INSERT INTO execution(task_id, status) VALUES (1, 'completed'), (1, 'aborted'), (1, 'pending')");
  for (const id of [1, 2, 3]) {
    db.exec(`INSERT INTO code_version(execution_id, attempt, dir_path) VALUES (${id}, 1, 'scripts/${id}')`);
    db.prepare("INSERT INTO verification_run(execution_id, code_version_id, content_digest, runtime_fingerprint, runtime_detail) VALUES (?, ?, ?, ?, '{}')").run(id, id, DIGEST, DIGEST);
  }
  const approval = db.prepare('INSERT INTO execution_approval(id, execution_id, code_version_id, verification_run_id, content_digest, runtime_fingerprint, intent_digest, decision, acknowledged_warnings) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)');
  approval.run(10, 1, 1, 1, DIGEST, DIGEST, DIGEST, 'approved');
  approval.run(11, 2, 2, 2, DIGEST, DIGEST, DIGEST, 'cancelled');
  db.prepare("INSERT INTO script_run(id, execution_id, code_version_id, approval_id, content_digest, runtime_fingerprint, dir_path, input_manifest) VALUES (20, 1, 1, 10, ?, ?, 'runs/1', '[]')").run(DIGEST, DIGEST);
  db.exec("INSERT INTO task_template(name, description) VALUES ('saved', 'd')");
  db.prepare("INSERT INTO template_revision(template_id, revision_number, source_execution_id, content_digest, entrypoint, summary, declared_inputs, declared_outputs, input_contract, contract_digest, runtime_fingerprint, runtime_detail, reads_wall_clock) VALUES (1, 1, 1, ?, 'main.py', 's', '[]', '[]', '{}', ?, ?, '{}', 0)").run(DIGEST, DIGEST, DIGEST);
  return connection;
}

describe('FEAT-123 approved access migration', () => {
  it('keeps every approval and the runs that depend on it, and reads them as shown', () => {
    const connection = beforeApprovedAccess();
    try {
      const db = connection.client;
      const approvals = () => db.prepare('SELECT * FROM execution_approval ORDER BY id').all();
      const runs = () => db.prepare('SELECT * FROM script_run').all();
      const before = { approvals: approvals(), runs: runs() };
      migrateDatabase(connection);
      migrateDatabase(connection);
      expect(approvals()).toEqual(before.approvals.map((row) => ({ ...row, basis: 'shown' })));
      expect(runs()).toEqual(before.runs);
      expect(db.prepare('SELECT access, access_rules_version, access_reasons FROM code_version WHERE id = 1').get()).toEqual({ access: null, access_rules_version: null, access_reasons: null });
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      db.exec('DELETE FROM task WHERE id = 1');
      expect([approvals(), runs()]).toEqual([[], []]);
    } finally { connection.close(); }
  });

  it('names checks for a shown approval and none for a saved task', () => {
    const connection = beforeApprovedAccess();
    try {
      migrateDatabase(connection);
      const insert = (basis: string, run: number | null) => connection.client.prepare("INSERT INTO execution_approval(execution_id, code_version_id, verification_run_id, basis, content_digest, runtime_fingerprint, intent_digest, decision) VALUES (3, 3, ?, ?, 'd', 'f', 'i', 'approved')").run(run, basis);
      expect(() => insert('shown', null)).toThrow(/CHECK/);
      expect(() => insert('saved_task', 3)).toThrow(/CHECK/);
      expect(() => insert('mystery', 3)).toThrow(/CHECK/);
      insert('saved_task', null);
      expect(() => insert('shown', 3)).toThrow(/UNIQUE/);
    } finally { connection.close(); }
  });

  it('holds one approval per revision, runtime, and rules version, and never changes a saved reason', () => {
    const connection = beforeApprovedAccess();
    try {
      migrateDatabase(connection);
      const db = connection.client;
      const insert = (runtime: string, rules: number) => db.prepare("INSERT INTO template_approval(revision_id, content_digest, runtime_fingerprint, rules_version, access) VALUES (1, 'd', ?, ?, '[]')").run(runtime, rules);
      insert('f', 1);
      insert('f', 2);
      insert('g', 1);
      expect(() => insert('f', 1)).toThrow(/UNIQUE/);
      expect(() => db.exec("UPDATE template_revision SET access_reasons = '[]'")).toThrow(/immutable/);
      db.exec('DELETE FROM task_template WHERE id = 1');
      expect(db.prepare('SELECT count(*) AS n FROM template_approval').get()).toEqual({ n: 0 });
    } finally { connection.close(); }
  });
});
