import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findLineEndingViolations, REFRESH_HELP } from './check-line-endings.mjs';

const ATTR = 'attr/text=auto eol=lf';
const listing = (...entries) => entries.map(([index, tree, path]) => `${index} ${tree} ${ATTR} \t${path}\0`).join('');

test('accepts an all-LF listing', () => assert.deepEqual(findLineEndingViolations(listing(['i/lf   ', 'w/lf   ', 'a.ts'], ['i/lf   ', 'w/lf   ', 'b.md'])), []));
test('accepts an empty listing', () => assert.deepEqual(findLineEndingViolations(''), []));
test('accepts a binary file, an empty file, and a path with spaces', () =>
  assert.deepEqual(findLineEndingViolations(listing(['i/-text', 'w/-text', 'logo.png'], ['i/none ', 'w/none ', 'empty.txt'], ['i/lf   ', 'w/lf   ', 'a file.md'])), []));
test('accepts a file missing from the working tree', () => assert.deepEqual(findLineEndingViolations(listing(['i/lf   ', 'w/     ', 'deleted.ts'])), []));
for (const [name, index, tree, state] of [
  ['CRLF in the working tree', 'i/lf   ', 'w/crlf ', 'w/crlf'],
  ['CRLF in the index', 'i/crlf ', 'w/lf   ', 'i/crlf'],
  ['mixed endings in the working tree', 'i/lf   ', 'w/mixed', 'w/mixed'],
  ['mixed endings in the index', 'i/mixed', 'w/lf   ', 'i/mixed'],
]) {
  test(`reports ${name} by path`, () =>
    assert.deepEqual(findLineEndingViolations(listing(['i/lf   ', 'w/lf   ', 'ok.ts'], [index, tree, 'my docs/bad.md'])), [`my docs/bad.md: ${state}`]));
}
test('the refresh steps ask for a clean tree before the reset', () => assert.ok(REFRESH_HELP.indexOf('git status --short') < REFRESH_HELP.indexOf('git reset --hard')));
