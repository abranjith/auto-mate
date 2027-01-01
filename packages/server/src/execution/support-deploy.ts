// The map helper and its outline (FEAT-122), copied beside the script
// environment so generated code can import them, and the pytest plugin that
// switches access off while tests run (FEAT-123). Application code. None of it
// limits or contains an approved script.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveWithin } from '../config/app-paths';

export const SUPPORT_SOURCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../runtime/support');
export const SUPPORT_FILES = ['automate_map.py', 'basemap.json.gz', 'automate_test_limits.py'] as const;
const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
const committed = new Map<string, string>();

/** Hash a committed file once per process. It does not change while the application runs. */
function committedDigest(file: string): string {
  const known = committed.get(file);
  if (known) return known;
  const digest = sha256(file);
  committed.set(file, digest);
  return digest;
}

/** The folder that goes on Python's import path. */
export function supportDirectory(envDir: string): string {
  return path.resolve(resolveWithin(envDir, 'support'));
}

/** Whether an installed file has exactly the committed bytes. */
function isCurrent(envDir: string, name: string, source: string): boolean {
  const installed = path.join(supportDirectory(envDir), name);
  return existsSync(installed) && sha256(installed) === committedDigest(path.join(source, name));
}

/**
 * Copy the helper files that are missing or different.
 * @param envDir The script environment's folder.
 * @param source The committed files; tests may name another folder.
 * @returns The names that were copied; empty when everything was current.
 */
export function deploySupport(envDir: string, source = SUPPORT_SOURCE): string[] {
  const directory = supportDirectory(envDir);
  mkdirSync(directory, { recursive: true });
  const stale = SUPPORT_FILES.filter((name) => !isCurrent(envDir, name, source));
  for (const name of stale) copyFileSync(path.join(source, name), path.join(directory, name));
  return stale;
}

/**
 * Compare the installed helper files with the committed ones.
 * @param envDir The script environment's folder.
 * @param source The committed files; tests may name another folder.
 * @returns True when every file is present and unchanged.
 */
export function verifySupport(envDir: string, source = SUPPORT_SOURCE): boolean {
  return SUPPORT_FILES.every((name) => isCurrent(envDir, name, source));
}
