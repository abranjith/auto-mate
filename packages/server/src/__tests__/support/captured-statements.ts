// Shared test support: the statements a repository call prepares, and the plan SQLite
// picks for each. Not a test file.
import { vi } from 'vitest';
import type { DatabaseConnection } from '../../db/client';

export interface CapturedStatement { sql: string; args: unknown[] }

/** Capture every statement a call prepares, with the arguments it was executed with. */
export function captureStatements(connection: DatabaseConnection, action: () => unknown): CapturedStatement[] {
  const client = connection.client;
  const original = client.prepare.bind(client);
  const seen: CapturedStatement[] = [];
  const spy = vi.spyOn(client, 'prepare').mockImplementation((sql: string) => {
    const statement = original(sql);
    const entry = { sql, args: [] as unknown[] }; seen.push(entry);
    for (const method of ['all', 'get', 'run', 'iterate'] as const) {
      const bound = statement[method].bind(statement) as (...args: unknown[]) => unknown;
      (statement as unknown as Record<string, unknown>)[method] = (...args: unknown[]) => { entry.args = args; return bound(...args); };
    }
    return statement;
  });
  try { action(); } finally { spy.mockRestore(); }
  return seen;
}

/** How SQLite would run a captured statement. */
export function plan(connection: DatabaseConnection, statement: CapturedStatement): string {
  return (connection.client.prepare(`explain query plan ${statement.sql}`).all(...(statement.args as never[])) as { detail: string }[]).map(({ detail }) => detail).join(' | ');
}
