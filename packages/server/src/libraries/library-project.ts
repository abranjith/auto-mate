// The uv project for one set of added libraries (FEAT-123): the included
// libraries at their exact versions, plus the names the AI asked for.
//
// uv ignores `no-build` and `exclude-newer` in `pyproject.toml` when it is told
// not to read configuration, and would then run a library's setup code while it
// only chooses versions. So they go in a `uv.toml` that is named on the command
// line, which also keeps the person's own uv settings out, and `--no-build` is
// given as an argument as well.

import { createHash } from 'node:crypto';
import { LIBRARY_MIN_AGE_DAYS } from '@automate/core';
import { PINNED_PYTHON_VERSION, SCRIPT_DEPENDENCY_SET } from '../execution/dependency-policy';
import type { LockedPackage } from './uv-lock';

const MACHINES: Readonly<Record<string, string>> = { 'win32-x64': 'AMD64', 'win32-arm64': 'ARM64', 'darwin-x64': 'x86_64', 'darwin-arm64': 'arm64', 'linux-x64': 'x86_64', 'linux-arm64': 'aarch64' };
const list = (values: readonly string[]) => `[${values.map((value) => JSON.stringify(value)).join(', ')}]`;

/**
 * Render the project file of a set. The same names always give the same text.
 * @param requested Normalized names, in order.
 * @param included Every package of the included environment, whose versions must not move.
 */
export function renderLibraryProject(requested: readonly string[], included: readonly Pick<LockedPackage, 'name' | 'version'>[], platform: NodeJS.Platform, arch: string): string {
  const machine = MACHINES[`${platform}-${arch}`] ?? arch;
  // Versions are chosen for this computer only, so only what it will install is checked.
  const here = list([`sys_platform == '${platform}' and platform_machine == '${machine}'`]);
  return [
    '# Written by Auto-Mate for one set of added libraries.',
    '[project]',
    'name = "automate-libraries"',
    'version = "0.0.0"',
    `requires-python = "==${PINNED_PYTHON_VERSION}"`,
    `dependencies = ${list([...SCRIPT_DEPENDENCY_SET.map(({ name, version }) => `${name}==${version}`), ...requested])}`,
    '',
    '[tool.uv]',
    'package = false',
    `environments = ${here}`,
    `required-environments = ${here}`,
    `constraint-dependencies = ${list(included.map(({ name, version }) => `${name}==${version}`))}`,
    '',
  ].join('\n');
}

/**
 * Render the settings for choosing versions: PyPI only, ready-built files only,
 * and nothing newer than the age limit. Included libraries are exempt from the age.
 */
export function renderLibrarySettings(included: readonly Pick<LockedPackage, 'name'>[], now: Date): string {
  const cutoff = new Date(now.getTime() - LIBRARY_MIN_AGE_DAYS * 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  return [
    'no-build = true',
    `exclude-newer = "${cutoff}"`,
    '',
    '[exclude-newer-package]',
    ...included.map(({ name }) => `${name} = false`),
    '',
    '[[index]]',
    'url = "https://pypi.org/simple"',
    'default = true',
    '',
  ].join('\n');
}

/** The identity of a set: its project file and its lock. */
export function librarySetDigest(pyproject: string, lockText: string): string {
  return createHash('sha256').update(pyproject).update('\0').update(lockText).digest('hex');
}
