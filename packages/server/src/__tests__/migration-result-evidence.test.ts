import { afterEach, describe, expect, it } from 'vitest';
import { migrateDatabase } from '../db/migrate';
import { databaseBefore } from './support/earlier-database';

const opened: { dispose(): void }[] = [];
afterEach(() => opened.splice(0).forEach((database) => database.dispose()));
const [A, B, C] = ['a', 'b', 'c'].map((letter) => letter.repeat(64));

/** The earlier schema with one task whose script has run. */
function withOneRun() {
  const database = databaseBefore('20261231171546_result_evidence');
  opened.push(database);
  const db = database.connection.client;
  db.exec("INSERT INTO task(name, description) VALUES ('t', 'd'); INSERT INTO execution(task_id, status) VALUES (1, 'completed'); INSERT INTO code_version(execution_id, attempt, dir_path) VALUES (1, 1, 'scripts/1');");
  db.prepare("INSERT INTO verification_run(execution_id, code_version_id, content_digest, runtime_fingerprint, runtime_detail) VALUES (1, 1, ?, ?, '{}')").run(A!, B!);
  db.prepare("INSERT INTO execution_approval(execution_id, code_version_id, verification_run_id, content_digest, runtime_fingerprint, intent_digest, decision, acknowledged_warnings) VALUES (1, 1, 1, ?, ?, ?, 'approved', 0)").run(A!, B!, C!);
  db.prepare("INSERT INTO script_run(execution_id, code_version_id, approval_id, content_digest, runtime_fingerprint, dir_path, input_manifest) VALUES (1, 1, 1, ?, ?, 'runs/1', '[]')").run(A!, B!);
  return database;
}

describe('FEAT-117 result_evidence migration', () => {
  it('keeps existing runs, enforces every rule, and goes with its task', () => {
    const { connection } = withOneRun();
    const db = connection.client;
    const before = db.prepare('SELECT * FROM script_run').all();
    migrateDatabase(connection);
    expect(db.prepare('SELECT * FROM script_run').all()).toEqual(before);
    const insert = db.prepare("INSERT INTO result_evidence(script_run_id, status, reason, evidence_json, duration_ms) VALUES (?, ?, ?, '{}', ?)");
    for (const [status, reason, duration] of [['done', null, 1], ['partial', 'bored', 1], ['measured', 'stopped', 1], ['partial', null, 1], ['measured', null, -1]] as const) expect(() => insert.run(1, status, reason, duration), `${status}/${reason}/${duration}`).toThrow(/CHECK/);
    expect(() => insert.run(99, 'measured', null, 1)).toThrow(/FOREIGN KEY/);
    insert.run(1, 'measured', null, 0);
    expect(() => insert.run(1, 'partial', 'time_limit', 1)).toThrow(/UNIQUE/);
    db.exec('DELETE FROM task WHERE id = 1');
    expect(db.prepare('SELECT count(*) AS n FROM result_evidence').get()).toEqual({ n: 0 });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });
});
