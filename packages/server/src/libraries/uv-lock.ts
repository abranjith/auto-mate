// Reads the parts of a `uv.lock` the library checks need: names, versions,
// where each package comes from, and its ready-built files. uv writes the file
// in one fixed layout, so this is a reader of that layout, not of TOML. What
// it cannot read is left out, and the checks refuse a package without files.

/** One ready-built file of a locked package. */
export interface LockedWheel { readonly filename: string; readonly uploadedAt: string | null }
export interface LockedPackage {
  readonly name: string;
  readonly version: string;
  /** True only for a package that comes from PyPI itself. */
  readonly fromPypi: boolean;
  /** Ready-built files on PyPI's own file host, each with a hash that uv compares after the download. */
  readonly wheels: readonly LockedWheel[];
}

const PYPI_SOURCE = 'source = { registry = "https://pypi.org/simple" }';
const WHEEL = /^ {4}\{ url = "https:\/\/files\.pythonhosted\.org\/[^"]*\/([^"/]+\.whl)", hash = "sha256:[0-9a-f]{64}"(?:, size = \d+)?(?:, upload-time = "([^"]+)")? \},$/;

/**
 * List the packages in a lock, without the project itself.
 * @param text The contents of `uv.lock`.
 * @returns Every locked package in file order.
 */
export function readLock(text: string): LockedPackage[] {
  return text.replace(/\r\n/g, '\n').split(/^\[\[package\]\]$/m).slice(1).flatMap((block) => {
    const name = /^name = "([^"]+)"$/m.exec(block)?.[1];
    const version = /^version = "([^"]+)"$/m.exec(block)?.[1];
    if (!name || !version || block.includes('source = { virtual = "." }')) return [];
    const wheels = block.split('\n').flatMap((line) => { const match = WHEEL.exec(line); return match ? [{ filename: match[1]!, uploadedAt: match[2] ?? null }] : []; });
    return [{ name, version, fromPypi: block.includes(`\n${PYPI_SOURCE}\n`), wheels }];
  });
}

/**
 * Take out the part that records how versions were chosen. It names the day of
 * the check, so the same libraries would otherwise look like a new set each day.
 * @param text The contents of `uv.lock`.
 * @returns The same lock without its `[options]` tables.
 */
export function withoutOptions(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/^\[options(?:\.[^\]]+)?\]\n(?:[^[\n][^\n]*\n|\n)*/gm, '');
}
