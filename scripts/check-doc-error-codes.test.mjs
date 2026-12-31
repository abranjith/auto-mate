import { mkdtempSync, mkdirSync, writeFileSync, rmSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDocErrorCodes } from './check-doc-error-codes.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Build a throwaway repository with the real error codes and the supplied docs. */
function fixture(docs) {
  const root = mkdtempSync(join(tmpdir(), 'doc-codes-'));
  mkdirSync(join(root, 'packages/core/src/errors'), { recursive: true });
  cpSync(join(repoRoot, 'packages/core/src/errors/error-codes.ts'), join(root, 'packages/core/src/errors/error-codes.ts'));
  mkdirSync(join(root, 'docs'), { recursive: true });
  for (const name of ['README.md', 'CHANGELOG.md']) writeFileSync(join(root, name), '# Placeholder\n');
  for (const pkg of ['core', 'server', 'web']) {
    mkdirSync(join(root, 'packages', pkg), { recursive: true });
    writeFileSync(join(root, 'packages', pkg, 'README.md'), '# Placeholder\n');
  }
  writeFileSync(join(root, 'docs/guide.md'), docs);
  return root;
}

test('accepts a document using only defined error codes', () => {
  const root = fixture('Errors report `AGENT_AUTH_UNAVAILABLE` and `VALIDATION_ERROR`.\n');
  assert.deepEqual(checkDocErrorCodes(root), []);
  rmSync(root, { recursive: true, force: true });
});

test('rejects a documented error code that does not exist', () => {
  const root = fixture('Errors report `AGENT_MADE_UP_CODE`.\n');
  const violations = checkDocErrorCodes(root);
  assert.equal(violations.length, 1);
  assert.match(violations[0], /AGENT_MADE_UP_CODE/);
  rmSync(root, { recursive: true, force: true });
});

test('accepts isolation wording that denies the guarantee', () => {
  const root = fixture('This milestone has no enforced isolation boundary. Working directories are not a security boundary.\n');
  assert.deepEqual(checkDocErrorCodes(root), []);
  rmSync(root, { recursive: true, force: true });
});

test('rejects an affirmative isolation claim', () => {
  const root = fixture('Generated code runs in a sandbox.\n');
  const violations = checkDocErrorCodes(root);
  assert.equal(violations.length, 1);
  assert.match(violations[0], /D03/);
  rmSync(root, { recursive: true, force: true });
});

for (const wording of ['Restricted execution is required before a target-user pilot.', 'A restricted runner is required before the\ntarget-user pilot.', 'Restricted execution is still required before any pilot with target users.', 'Do not use this preview for a target-user pilot.']) {
  test(`rejects wording that forbids the invited pilot: ${wording.slice(0, 45)}`, () => {
    const root = fixture(`${wording}\n`);
    const violations = checkDocErrorCodes(root);
    assert.equal(violations.length, 1);
    assert.match(violations[0], /P02/);
    rmSync(root, { recursive: true, force: true });
  });
}

test('accepts the invited pilot position', () => {
  const root = fixture('This version is for a small invited pilot. Generated code runs with no isolation boundary. A restricted runner is required before the app opens beyond the invited group.\n');
  assert.deepEqual(checkDocErrorCodes(root), []);
  rmSync(root, { recursive: true, force: true });
});

for (const wording of ['The app never accepts an API key.', 'Auto-Mate never asks for a key.', 'Settings does not store your API key.', 'There is no field to type\nan API key.', 'Keys are never entered in the browser.']) {
  test(`rejects the retired rule about keys: ${wording.slice(0, 40).replace('\n', ' ')}`, () => {
    const root = fixture(`${wording}\n`);
    const violations = checkDocErrorCodes(root);
    assert.ok(violations.length >= 1);
    assert.match(violations[0], /FEAT-116/);
    rmSync(root, { recursive: true, force: true });
  });
}

test('accepts how a key is entered and kept now', () => {
  const root = fixture('Enter your API key in the app. Auto-Mate never shows a saved key again, and never stores a key in its database. A script it runs could read the saved file.\n');
  assert.deepEqual(checkDocErrorCodes(root), []);
  rmSync(root, { recursive: true, force: true });
});

test('passes against the real documentation set', () => {
  assert.deepEqual(checkDocErrorCodes(repoRoot), []);
});
