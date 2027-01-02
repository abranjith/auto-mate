// Finds code that Python would run by itself as it starts (FEAT-123). It is
// read from disk after the files are in place and before Python is started.
//
// Python runs each line of a `.pth` file that begins with `import`, and loads
// `sitecustomize` and `usercustomize`. Two well-known files are allowed by
// their exact text: the one uv writes, and the one setuptools ships.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { normalizeLibraryName } from '@automate/core';
import { PINNED_PYTHON_VERSION } from '../execution/dependency-policy';

const KNOWN: Readonly<Record<string, string>> = {
  '_virtualenv.pth': 'import _virtualenv',
  'distutils-precedence.pth': "import os; var = 'SETUPTOOLS_USE_DISTUTILS'; enabled = os.environ.get(var, 'local') == 'local'; enabled and __import__('_distutils_hack').add_shim();",
};
/** Where Python's `splitlines` ends a line, which is in more places than an editor shows. */
// eslint-disable-next-line no-control-regex
const LINE_END = /\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/;
const CUSTOMIZE = /^(?:site|user)customize(?:\.|$)/i;

/** The folder a prepared environment's libraries are in. */
export function sitePackages(envDir: string, platform: NodeJS.Platform): string {
  return platform === 'win32' ? path.join(envDir, '.venv', 'Lib', 'site-packages') : path.join(envDir, '.venv', 'lib', `python${PINNED_PYTHON_VERSION.split('.').slice(0, 2).join('.')}`, 'site-packages');
}

/**
 * Look for start-up code among installed libraries.
 * @returns The library that brought it (or the file's name when none claims it), or null when there is none.
 */
export function findStartupCode(envDir: string, platform: NodeJS.Platform): string | null {
  const folder = sitePackages(envDir, platform);
  const names = readdirSync(folder);
  const found = names.find((name) => CUSTOMIZE.test(name) || (/\.pth$/i.test(name) && runsCode(path.join(folder, name), name)));
  return found === undefined ? null : ownerOf(folder, names, found) ?? found;
}

/** Python strips nothing before `import`, and accepts a space or a tab after it. */
function runsCode(file: string, name: string): boolean {
  const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  return text.trim() !== KNOWN[name] && text.split(LINE_END).some((line) => /^import[ \t]/.test(line));
}

/** Each library lists its own files in a RECORD. */
function ownerOf(folder: string, names: readonly string[], file: string): string | null {
  for (const info of names.filter((name) => name.endsWith('.dist-info'))) {
    const record = path.join(folder, info, 'RECORD');
    if (existsSync(record) && readFileSync(record, 'utf8').split(/\r?\n/).some((line) => line.startsWith(`${file},`) || line.startsWith(`${file}/`))) return normalizeLibraryName(info.replace(/-[^-]+\.dist-info$/, ''));
  }
  return null;
}
