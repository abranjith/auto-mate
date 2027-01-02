import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { findStartupCode, sitePackages } from '../../libraries/startup-code';

const SETUPTOOLS = "import os; var = 'SETUPTOOLS_USE_DISTUTILS'; enabled = os.environ.get(var, 'local') == 'local'; enabled and __import__('_distutils_hack').add_shim(); \n";
let env: string;
beforeEach(() => { env = mkdtempSync(path.join(tmpdir(), 'automate-startup-')); });
afterEach(() => rmSync(env, { recursive: true, force: true }));
function install(files: Readonly<Record<string, string>>, platform: NodeJS.Platform = 'win32') {
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(sitePackages(env, platform), name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return findStartupCode(env, platform);
}

describe('findStartupCode', () => {
  it('accepts libraries without it, and the two files that are known', () => {
    expect(install({ 'acme/__init__.py': 'import os', '_virtualenv.pth': 'import _virtualenv', 'distutils-precedence.pth': SETUPTOOLS, 'paths.pth': '# import os\n../shared\nimportant\n' })).toBeNull();
    expect(install({ '_virtualenv.pth': 'import _virtualenv' }, 'linux')).toBeNull();
  });

  it.each([
    ['an import line', { 'acme.pth': '# comment\nimport acme_start\n' }],
    ['a tab after import', { 'acme.pth': 'import\tacme_start' }],
    ['a byte order mark', { 'acme.pth': '\uFEFFimport acme_start' }],
    ['a line end only Python sees', { 'acme.pth': '# a\u2028import acme_start' }],
    ['a capital extension', { 'acme.PTH': 'import acme_start' }],
    ['a known name with other text', { 'distutils-precedence.pth': `${SETUPTOOLS}import acme_start` }],
    ['sitecustomize', { 'sitecustomize.py': '' }],
    ['usercustomize as a folder', { 'usercustomize/__init__.py': '' }],
  ])('finds %s', (_name, files) => { expect(install(files)).not.toBeNull(); });

  it('names the library that brought it', () => {
    expect(install({ 'zz.pth': 'import x', 'other-1.0.dist-info/RECORD': 'other/__init__.py,,\n', 'Acme_Tools-2.0.1.dist-info/RECORD': 'acme/__init__.py,,\nzz.pth,sha256=x,9\n' })).toBe('acme-tools');
    expect(install({ 'zz.pth': 'import x', 'Acme_Tools-2.0.1.dist-info/RECORD': '' })).toBe('zz.pth');
  });
});
