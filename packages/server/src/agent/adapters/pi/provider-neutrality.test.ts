/**
 * Product code names no provider (plan P08). Pi's catalog is the only list, so
 * a string equal to one of its ids is a sign that a special case crept in.
 */
import { expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { InMemoryCredentialStore } from '@earendil-works/pi-ai';

const packages = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
const SCANNED = [
  'core/src/agent', 'core/src/setup', 'core/src/contracts', 'server/src/agent', 'server/src/setup', 'server/src/routes',
  'web/src/components/settings', 'web/src/components/setup', 'web/src/routes', 'web/src/api',
];

/** Product source files below a folder: no tests and no test support. */
function sources(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return /^(testing|__tests__|__fixtures__)$/.test(entry.name) ? [] : sources(full);
    return /\.tsx?$/.test(entry.name) && !entry.name.includes('.test.') ? [full] : [];
  });
}
/** Quoted strings of a source that equal a provider id. */
const named = (source: string, ids: ReadonlySet<string>) => [...source.matchAll(/(['"`])([\w.-]+)\1/g)].map((match) => match[2]!).filter((text) => ids.has(text));

it('uses no provider id anywhere in the agent, setup, and settings code', async () => {
  // Pi writes a file beside the one named here, so it must not be inside the repository.
  const scratch = mkdtempSync(path.join(tmpdir(), 'automate-neutral-'));
  const runtime = await ModelRuntime.create({ credentials: new InMemoryCredentialStore(), modelsPath: path.join(scratch, 'models.json'), allowModelNetwork: false });
  const ids = new Set(runtime.getProviders().map(({ id }) => id));
  await runtime.dispose();
  rmSync(scratch, { recursive: true, force: true });
  expect(ids.size).toBeGreaterThan(20);
  expect(named(`const id = '${[...ids][0]}';`, ids)).toHaveLength(1);
  const files = SCANNED.flatMap((dir) => sources(path.join(packages, dir)));
  expect(files.length).toBeGreaterThan(40);
  expect(files.flatMap((file) => named(readFileSync(file, 'utf8'), ids).map((id) => `${path.relative(packages, file)}: ${id}`))).toEqual([]);
});
