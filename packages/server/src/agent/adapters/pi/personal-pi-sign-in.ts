/**
 * The person's own Pi sign-in on this computer (FEAT-116 TASK-001).
 *
 * This is the person's file: nothing here writes to it, and finding it never
 * opens a Pi runtime, because resolving a stored key can run a command the
 * person put there. Only the names and types of the entries are looked at.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { getAgentDir, readStoredCredential } from '@earendil-works/pi-coding-agent';
import type { AgentAuthSelection } from '@automate/core';

/**
 * Where the person's own sign-in is: the chosen file, or where Pi keeps it.
 *
 * @param auth The saved selection; a `personal-pi` one may name a file.
 * @returns An absolute path, which may not exist. It must never be logged or returned by the API.
 * @example personalPiAuthPath({ mode: 'personal-pi' })
 */
export function personalPiAuthPath(auth: AgentAuthSelection): string {
  if (auth.mode === 'personal-pi' && auth.authPath !== undefined) return path.resolve(auth.authPath);
  return path.join(getAgentDir(), 'auth.json');
}

/**
 * List which providers the person signed in to with Pi.
 *
 * @param authPath The file to look at.
 * @returns Provider ids whose entry is a key or an account. Empty when the file is missing, unreadable, or malformed.
 * @example findPersonalProviders(personalPiAuthPath({ mode: 'personal-pi' }))
 */
export function findPersonalProviders(authPath: string): readonly string[] {
  let entries: unknown;
  try { entries = JSON.parse(readFileSync(authPath, 'utf8').replace(/^\uFEFF/, '')); }
  catch { return []; }
  if (typeof entries !== 'object' || entries === null || Array.isArray(entries)) return [];
  return Object.keys(entries).filter((id) => {
    const type = readStoredCredential(id, authPath)?.type;
    return type === 'api_key' || type === 'oauth';
  });
}
