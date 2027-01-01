// Shared test support: a database at the schema before one migration, for tests
// that prove a migration keeps existing rows. Not a test file.
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ensureAppDirectories, getAppPaths } from '../../config/app-paths';
import { openDatabase, type DatabaseConnection } from '../../db/client';
import { MIGRATIONS_FOLDER, migrateDatabase } from '../../db/migrate';

/** Open a temporary database with every migration that comes before `migration`. `apply` adds that one and none after it. Call `dispose` when done. */
export function databaseBefore(migration: string): { connection: DatabaseConnection; apply(): void; dispose(): void } {
  const root = mkdtempSync(path.join(tmpdir(), 'automate-earlier-schema-'));
  const paths = getAppPaths(root);
  ensureAppDirectories(paths);
  const earlier = path.join(root, 'earlier');
  mkdirSync(earlier);
  const folders = readdirSync(MIGRATIONS_FOLDER).filter((name) => name < migration && statSync(path.join(MIGRATIONS_FOLDER, name)).isDirectory());
  for (const folder of folders) cpSync(path.join(MIGRATIONS_FOLDER, folder), path.join(earlier, folder), { recursive: true });
  const connection = openDatabase(paths);
  migrateDatabase(connection, earlier);
  const apply = () => { cpSync(path.join(MIGRATIONS_FOLDER, migration), path.join(earlier, migration), { recursive: true }); migrateDatabase(connection, earlier); };
  return { connection, apply, dispose: () => { connection.close(); rmSync(root, { recursive: true, force: true }); } };
}
