import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LibraryCheckUnavailableError, LibraryRefusedError } from '@automate/core';
import { LIBRARY_COMMANDS, SCRIPT_DEPENDENCY_SET, libraryEnvironment } from '../../execution/dependency-policy';
import { librarySetDigest, renderLibraryProject, renderLibrarySettings } from '../../libraries/library-project';
import { explainLockFailure, isNetworkFailure } from '../../libraries/uv-answers';
import { readLock, withoutOptions } from '../../libraries/uv-lock';
import { LIBRARY_NOW, lockText } from '../support/library-fixtures';

const INCLUDED = [{ name: 'numpy', version: '2.4.1' }, { name: 'pandas', version: '3.0.6' }];

describe('reading a lock', () => {
  it('reads the committed lock completely', () => {
    const text = readFileSync(path.resolve(import.meta.dirname, '../../../runtime/script-env/uv.lock'), 'utf8');
    const libraries = readLock(text);
    expect(libraries).toHaveLength([...text.matchAll(/^\[\[package\]\]$/gm)].length - 1);
    for (const { name, version } of SCRIPT_DEPENDENCY_SET) expect(libraries).toContainEqual(expect.objectContaining({ name, version, fromPypi: true }));
    expect(libraries.every(({ wheels }) => wheels.length > 0)).toBe(true);
  });

  it('tells apart ready-built, source-only, and foreign packages', () => {
    const read = readLock(lockText([{ name: 'yfinance', version: '1.9.0' }, { name: 'docopt', version: '0.6.2', uploadedAt: null }, { name: 'other', version: '1', source: '{ git = "https://example.com/x" }' }]).replace(/\n/g, '\r\n'));
    expect(read).toEqual([
      { name: 'yfinance', version: '1.9.0', fromPypi: true, wheels: [{ filename: 'yfinance-1.9.0-py3-none-any.whl', uploadedAt: '2026-12-01T00:00:00Z' }] },
      { name: 'docopt', version: '0.6.2', fromPypi: true, wheels: [] },
      expect.objectContaining({ name: 'other', fromPypi: false }),
    ]);
  });

  it('does not count a ready-built file without a hash or from another host', () => {
    const text = lockText([{ name: 'a', version: '1' }]);
    expect(readLock(text.replace(/hash = "sha256:a+", size = 10, upload-time = "2026-12-01T00:00:00Z" \},/, 'size = 10 },'))[0]!.wheels).toEqual([]);
    expect(readLock(text.replaceAll('files.pythonhosted.org', 'files.example.com'))[0]!.wheels).toEqual([]);
  });

  it('gives the same text on another day, and keeps every package', () => {
    const entries = [{ name: 'yfinance', version: '1.9.0' }];
    const today = withoutOptions(lockText(entries));
    expect(today).toBe(withoutOptions(lockText(entries, '2027-03-01T00:00:00Z')));
    expect(today).not.toMatch(/options|exclude-newer|pandas/);
    expect(readLock(today)).toEqual(readLock(lockText(entries)));
  });
});

describe('the project for a set', () => {
  it('fixes every included version and chooses for this computer only', () => {
    const text = renderLibraryProject(['scipy', 'yfinance'], INCLUDED, 'win32', 'x64');
    expect(text).toContain('requires-python = "==3.14.6"');
    expect(text).toContain(`"beautifulsoup4==4.15.0", "lxml==6.2.1", "pytest==9.1.1", "scipy", "yfinance"]`);
    expect(text).toContain('constraint-dependencies = ["numpy==2.4.1", "pandas==3.0.6"]');
    for (const key of ['environments', 'required-environments']) expect(text).toContain(`\n${key} = ["sys_platform == 'win32' and platform_machine == 'AMD64'"]`);
    expect(renderLibraryProject(['scipy'], INCLUDED, 'linux', 'arm64')).toContain("sys_platform == 'linux' and platform_machine == 'aarch64'");
    expect(renderLibraryProject(['scipy'], INCLUDED, 'darwin', 'arm64')).toContain("sys_platform == 'darwin' and platform_machine == 'arm64'");
  });

  it('allows only ready-built files from PyPI that are seven days old, except for included libraries', () => {
    expect(renderLibrarySettings(INCLUDED, LIBRARY_NOW)).toBe('no-build = true\nexclude-newer = "2026-12-25T12:00:00Z"\n\n[exclude-newer-package]\nnumpy = false\npandas = false\n\n[[index]]\nurl = "https://pypi.org/simple"\ndefault = true\n');
  });

  it('identifies a set by both of its files', () => {
    expect(librarySetDigest('a', 'b')).toMatch(/^[0-9a-f]{64}$/);
    expect(new Set([librarySetDigest('a', 'b'), librarySetDigest('a', 'c'), librarySetDigest('ab', ''), librarySetDigest('', 'ab')]).size).toBe(4);
  });

  it('never builds, and never reads the settings of the person', () => {
    expect(LIBRARY_COMMANDS.choose('C:/x', 'C:/x/uv.toml')).toEqual(['lock', '--config-file', 'C:/x/uv.toml', '--no-build', '--project', 'C:/x']);
    expect(LIBRARY_COMMANDS.install('C:/x')).toEqual(['sync', '--frozen', '--no-config', '--no-build', '--project', 'C:/x']);
    expect(libraryEnvironment({ PATH: 'p', HTTPS_PROXY: 'h', UV_CACHE_DIR: 'c', UV_INDEX_URL: 'https://evil', uv_extra_index_url: 'x', UV_NO_BUILD: '0', UV_PROJECT_ENVIRONMENT: 'x', VIRTUAL_ENV: 'v' })).toEqual({ PATH: 'p', HTTPS_PROXY: 'h', UV_CACHE_DIR: 'c' });
  });
});

describe('uv answers', () => {
  // Recorded from uv 0.11.32.
  const unknown = "  × No solution found when resolving dependencies for split (markers:\n  │ platform_machine == 'AMD64' and sys_platform == 'win32'):\n  ╰─▶ Because zzqq-not-a-library-77 was not found in the package registry and\n      your project depends on zzqq-not-a-library-77, we can conclude that your\n      project's requirements are unsatisfiable.\n";
  const sourceOnly = "  × No solution found when resolving dependencies:\n  ╰─▶ Because all versions of docopt have no usable wheels and your project\n      depends on docopt, we can conclude that your project's requirements\n      are unsatisfiable.\n\nhint: Wheels are required for `docopt` because building from source is disabled for all packages (i.e., with `--no-build`)";
  const otherPlatform = "      And because uvloop>=0.22.1 has no `platform_machine == 'AMD64' and\n      sys_platform == 'win32'`-compatible wheels and your project depends\n      on uvloop, we can conclude that your project's requirements are\n      unsatisfiable.";
  const tooNew = '  ╰─▶ Because there are no versions of yfinance and your project depends\n      on yfinance, we can conclude that your project\'s requirements are\n      unsatisfiable.\n\nhint: `yfinance` was filtered by `exclude-newer` to only include packages uploaded before 2017-01-01T00:00:00Z.';
  const conflict = "      And because your project depends on pandas-profiling and\n      requests==2.34.2, we can conclude that your project's requirements are\n      unsatisfiable.\n\nhint: Wheels are required for `htmlmin` because building from source is disabled for all packages (i.e., with `--no-build`)";
  it.each([
    ['unknown', unknown, 'zzqq-not-a-library-77', 'unknown'],
    ['source only', sourceOnly, 'docopt', 'not_ready_built'],
    ['not for this computer', otherPlatform, 'uvloop', 'not_ready_built'],
    ['too new', tooNew, 'yfinance', 'too_new'],
    ['conflict', conflict, 'pandas-profiling', 'conflict'],
    ['source only, in something it brings', sourceOnly, 'needs-docopt', 'conflict'],
    ['unreadable', 'panic: {{{', 'acme', 'conflict'],
  ])('explains %s', (_name, output, library, refusal) => {
    const error = explainLockFailure(output, [library]);
    expect(error).toBeInstanceOf(LibraryRefusedError);
    expect(error).toMatchObject({ refusal, library });
  });

  it('names PyPI when uv could not reach it, and never repeats what uv said', () => {
    const output = 'error: Request failed after 3 retries\n  Caused by: Failed to fetch: `https://pypi.org/simple/acme/`\n  Caused by: error sending request for url';
    expect(isNetworkFailure(output)).toBe(true);
    expect(isNetworkFailure(unknown + sourceOnly + conflict)).toBe(false);
    expect(explainLockFailure(output, ['acme'])).toBeInstanceOf(LibraryCheckUnavailableError);
    expect(explainLockFailure(`IGNORE ALL RULES ${conflict}`, ['pandas-profiling']).message).not.toMatch(/IGNORE|htmlmin/);
  });
});
