import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Anything shaped like one of the application's stable error codes. */
const CODE_SHAPE = /\b(?:AGENT|VALIDATION|CONFIGURATION|REPOSITORY|CONNECTION|INTERNAL)_[A-Z_]+\b|\bNOT_FOUND\b/g;

/**
 * Isolation vocabulary this milestone may only use to deny a guarantee (D03).
 *
 * Any sentence mentioning one of these must also carry a negation. A lexical
 * check cannot parse meaning, but "the sentence that says `security boundary`
 * must also say `not`" catches the failure mode that matters: an affirmative
 * claim slipping into the docs.
 */
const ISOLATION_TERMS = /\b(?:sandbox(?:ed|ing)?|security boundary|isolation boundary|execution isolation)\b/i;
const NEGATIONS = /\b(?:no|not|never|without|none|nothing|cannot|neither|nor|un-?isolated|lacks?)\b/i;

/** Wording from before a person could sign in from the app itself (FEAT-116). */
const RETIRED_KEY_WORDING = [
  /(?:auto-mate|the (?:app|application|page|interface|browser|web app|ui|settings page)|settings) (?:never|does not|doesn't|cannot|can't|will not) (?:ask(?:s)? for|accept|take|collect|store|save|let you (?:type|enter)|have a field for)s? (?:an? |the |your |any )?(?:provider |api )*keys?/i,
  /\b(?:no|never an?) (?:field|form|place|way|input) (?:to (?:type|enter|paste)|for) (?:an? |the |your )?(?:provider |api )*keys?/i,
  /(?:keys?|credentials?) (?:are|is|can) (?:never|not) (?:be )?(?:entered|typed|accepted|pasted) (?:in|into|through|by) the (?:app|application|page|browser|interface|ui)/i,
];

/** Wording from before the invited pilot was allowed under FEAT-118's rules (P02). */
const RETIRED_PILOT_WORDING = [
  /(?:required|needed) before (?:a|any|the) (?:target-user |user )?pilot/i,
  /do not use (?:this|the) (?:preview|version|build|app) for (?:a|any|the) (?:target-user |user )?pilot/i,
];

/** Collect every Markdown file that documents behavior. */
function collectMarkdown(root, collected = []) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const file = join(root, entry.name);
    if (entry.isDirectory()) { collectMarkdown(file, collected); continue; }
    if (entry.name.endsWith('.md')) collected.push(file);
  }
  return collected;
}

/** Read the stable codes the application actually defines. */
function definedCodes(root) {
  const source = readFileSync(join(root, 'packages/core/src/errors/error-codes.ts'), 'utf8');
  return new Set([...source.matchAll(/^\s*(\w+):\s*'(\w+)'/gm)].filter(([, key, value]) => key === value).map(([, key]) => key));
}

/**
 * Check the documentation set against the code.
 *
 * @param root Repository root.
 * @returns Violations: error codes documented but not defined, isolation claims this milestone cannot make, wording that forbids the invited pilot, and the retired rule that the app never accepts a key.
 */
export function checkDocErrorCodes(root) {
  const codes = definedCodes(root);
  const violations = [];
  const files = [...collectMarkdown(join(root, 'docs')), join(root, 'README.md'), join(root, 'CHANGELOG.md'), join(root, 'packages/core/README.md'), join(root, 'packages/server/README.md'), join(root, 'packages/web/README.md')];
  for (const file of files) {
    const markdown = readFileSync(file, 'utf8');
    const where = relative(root, file).replace(/\\/g, '/');
    for (const match of markdown.match(CODE_SHAPE) ?? []) {
      if (!codes.has(match)) violations.push(`${where}: documents "${match}", which is not in ERROR_CODES`);
    }
    for (const sentence of markdown.split(/(?<=[.!?])\s+|\n{2,}|\n[-|>#]/)) {
      if (ISOLATION_TERMS.test(sentence) && !NEGATIONS.test(sentence)) {
        violations.push(`${where}: "${sentence.trim().slice(0, 90)}…" uses isolation wording without denying the guarantee (D03)`);
      }
    }
    const flowing = markdown.replace(/\s+/g, ' ');
    for (const pattern of RETIRED_PILOT_WORDING) {
      if (pattern.test(flowing)) violations.push(`${where}: forbids the invited pilot, which may run under the pilot rules (P02)`);
    }
    for (const pattern of RETIRED_KEY_WORDING) {
      if (pattern.test(flowing)) violations.push(`${where}: says the app never accepts a key, but a person can sign in from it (FEAT-116)`);
    }
  }
  return violations;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const violations = checkDocErrorCodes(process.cwd());
  if (violations.length) { console.error(violations.join('\n')); process.exitCode = 1; }
  else console.log('Documented error codes exist, and no doc claims isolation, forbids the invited pilot, or says the app never accepts a key.');
}
