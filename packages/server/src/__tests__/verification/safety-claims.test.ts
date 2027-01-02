// FEAT-123 TASK-010: no page, screen, or prompt may repeat a claim about safety
// that is no longer true, or one that never was.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { NO_FILE_SYSTEM_PROMPT, UNRESTRICTED_RUN_NOTICE, renderCodeContract } from '@automate/core';
import { SCRIPT_DEPENDENCY_SET } from '../../execution/dependency-policy';
import { GENERATION_SYSTEM_PROMPT } from '../../generation/code-generation-run-strategy';

const repo = path.resolve(import.meta.dirname, '..', '..', '..', '..', '..');

/** Each claim, how to spot it, and a sentence that made it. */
const OLD_CLAIMS: readonly (readonly [claim: string, pattern: RegExp, example: string])[] = [
  ['a container must come first', /restricted runner is (?:planned|required)/i, 'a restricted runner is planned and is required before the app opens to anyone else.'],
  ['the network is blocked', /\bnetwork (?:access )?is (?:always )?(?:blocked|disabled|forbidden|refused)\b/i, 'The network is blocked for scripts.'],
  ['libraries are fixed', /never resolves (?:dependencies|a new lock)|cannot (?:install|add) (?:other|others)|only these (?:packages|libraries)/i, 'application runtime never resolves dependencies.'],
  ['code is checked at every start', /(?:code|script)[^.\n]{0,40} (?:before each (?:start|run)|before every (?:start|run)|every time it (?:runs|starts))/i, 'Auto-Mate reads generated code before each start'],
  ['saved code always needs an approval', /still runs verification, needs a person's approval/i, "It still runs verification, needs a person's approval, and executes Python"],
  ['nothing is checked or run yet', /No verification or real run yet/i, '**No verification or real run yet.**'],
  ['code is contained', /\b(?:code|script|scripts|program|programs|library|libraries) (?:is|are|runs|run) (?:fully |safely |always )?(?:contained|isolated|sandboxed|in a sandbox|in isolation)\b/i, 'Your script runs in a sandbox.'],
];

/** Every file below a folder that ends like this, tests left out. */
function files(folder: string, ending: RegExp): string[] {
  return readdirSync(path.join(repo, folder), { recursive: true, encoding: 'utf8' })
    .map((name) => path.join(folder, name))
    .filter((name) => ending.test(name) && !/__tests__|[\\/]testing[\\/]|\.test\./.test(name));
}
const read = (name: string): string => readFileSync(path.join(repo, name), 'utf8');
const pages = ['README.md', ...['core', 'server', 'web'].map((name) => `packages/${name}/README.md`), ...files('docs', /\.md$/)];
const source = ['core', 'server', 'web'].flatMap((name) => files(`packages/${name}/src`, /\.tsx?$/));
const contract = renderCodeContract({ platform: 'win32', pythonVersion: null, dependencies: SCRIPT_DEPENDENCY_SET.map(({ name }) => name), inputFiles: [], attemptLimit: 3 });

describe('claims about safety', () => {
  it.each(OLD_CLAIMS)('%s: is recognized in the old sentence', (_claim, pattern, example) => {
    expect(example).toMatch(pattern);
  });

  it.each(OLD_CLAIMS)('%s: is not said on any page, in the app, or to the AI', (_claim, pattern) => {
    expect(pages.length).toBeGreaterThan(15);
    expect(source.length).toBeGreaterThan(200);
    expect([...pages, ...source].filter((name) => pattern.test(read(name)))).toEqual([]);
    for (const prompt of [GENERATION_SYSTEM_PROMPT, NO_FILE_SYSTEM_PROMPT, contract]) expect(prompt).not.toMatch(pattern);
  });

  it.each(['README.md', 'docs/quickstart.md', 'docs/usage.md'])('%s says what is shown before a run, and that the check can be got around', (name) => {
    const page = read(name);
    expect(page).toMatch(/websites, other folders, other programs, and added libraries/);
    expect(page).toMatch(/a script can get around it/);
    expect(page).toMatch(/does not read the code inside libraries/);
  });

  it('tells the person that libraries are shown and not looked into', () => {
    expect(UNRESTRICTED_RUN_NOTICE).toMatch(/added libraries it will use/);
    expect(UNRESTRICTED_RUN_NOTICE).toMatch(/can't see inside a library/);
  });

  it('tells the AI that it can ask for a library, and what is switched off in tests', () => {
    expect(contract).toMatch(/call request_library/);
    expect(contract).toMatch(/switched off while tests run/);
  });
});
