// Shared test support: tasks, runs, files, and saved tasks written straight to the
// tables that Home reads, so that a test can state exact times and statuses. Not a test file.
import type { ExecutionStatus } from '@automate/core';
import type { DatabaseConnection } from '../../db/client';

const DIGEST = 'a'.repeat(64);

/** Writers over one database. Times are whole seconds since 1970. */
export function homeRows({ client }: Pick<DatabaseConnection, 'client'>) {
  const insert = (sql: string, ...values: (string | number | null)[]): number => Number(client.prepare(sql).run(...values).lastInsertRowid);
  return {
    task: (name: string, files: readonly string[] = []): number => {
      const id = insert("insert into task(name, description) values (?, 'd')", name);
      files.forEach((file) => insert("insert into upload(task_id, original_filename, stored_filename, file_path, format, mime_type, byte_size, sha256) values (?, ?, ?, ?, 'csv', 'text/csv', 1, ?)", id, file, `${id}-${file}`, `uploads/${id}-${file}`, DIGEST));
      return id;
    },
    run: (taskId: number, status: ExecutionStatus, completedAt: number | null = null): number => insert('insert into execution(task_id, status, completed_at) values (?, ?, ?)', taskId, status, completedAt),
    saved: (name: string, createdAt = 1, manualMinutes: number | null = null): number => insert("insert into task_template(name, description, created_at, manual_minutes) values (?, 'd', ?, ?)", name, createdAt, manualMinutes),
    /** Mark a run as one of a saved task. */
    reuse: (executionId: number, templateId: number, kind: 'run' | 'replay' | 'repair' = 'run', createdAt = 10): number => insert("insert into execution_reuse(execution_id, kind, template_id, template_name, revision_number, revision_digest, created_at) values (?, ?, ?, 'n', 1, ?, ?)", executionId, kind, templateId, DIGEST, createdAt),
    /** A file of a run, without the script run it would belong to. */
    file: (taskId: number, executionId: number, name: string, declared = true): void => {
      client.exec('pragma foreign_keys = off');
      insert("insert into artifact(execution_id, task_id, script_run_id, filename, file_path, type, extension, mime_type, render_mode, declared, byte_size, sha256) values (?, ?, ?, ?, ?, 'csv', 'csv', 'text/csv', 'table', ?, 1, ?)", executionId, taskId, executionId, name, `runs/${executionId}/${name}`, declared ? 1 : 0, DIGEST);
      client.exec('pragma foreign_keys = on');
    },
  };
}
