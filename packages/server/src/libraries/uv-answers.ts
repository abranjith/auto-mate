// Turns uv's answers into the application's own reasons. uv's text can quote
// package metadata, so it never leaves this file: only a reason and, when it
// reads as one, a library name.

import { LibraryCheckUnavailableError, LibraryRefusedError, normalizeLibraryName, type LibraryRefusal } from '@automate/core';

const NETWORK = /error sending request|failed to (?:fetch|download)|dns error|connection (?:refused|reset|closed)|could not connect|tls|certificate|timed out|status (?:code|server error)/i;
/** Each pattern names the library in its first group. Order matters: the clearest cause first. */
const CAUSES: readonly (readonly [LibraryRefusal, RegExp])[] = [
  ['unknown', /([\w.-]+) was not found in the package registry/],
  ['too_new', /`([\w.-]+)` was filtered by `exclude-newer`/],
  ['not_ready_built', /(?:all versions of |, )([\w.-]+) have no usable wheels/],
  ['not_ready_built', /([\w.-]+)[=<>!~][\w.,<>=!~-]* has no [^,]*(?:-compatible|usable) wheels/],
];

/** Whether uv stopped because it could not reach PyPI. */
export const isNetworkFailure = (output: string): boolean => NETWORK.test(output);

/**
 * Explain why uv could not choose versions.
 * @param output uv's error text. Lines are wrapped and drawn with box characters.
 * @param requested The names that were asked for.
 * @returns The error to raise. An unclear answer counts as a library that does not fit.
 */
export function explainLockFailure(output: string, requested: readonly string[]): LibraryRefusedError | LibraryCheckUnavailableError {
  const text = output.replace(/[│╰─▶×]/g, ' ').replace(/\s+/g, ' ');
  const found = CAUSES.flatMap(([refusal, pattern]) => { const name = normalizeLibraryName(pattern.exec(text)?.[1] ?? ''); return name ? [{ refusal, name }] : []; });
  // A cause in something the library brings along can be one of several reasons, so only a requested name is certain.
  const certain = found.find(({ name }) => requested.includes(name));
  if (certain) return new LibraryRefusedError(certain.refusal, certain.name);
  if (found.length === 0 && isNetworkFailure(text)) return new LibraryCheckUnavailableError('PyPI');
  return new LibraryRefusedError('conflict', requested.find((name) => text.includes(name)) ?? requested[0]!);
}
