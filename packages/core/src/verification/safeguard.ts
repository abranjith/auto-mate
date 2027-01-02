// ---------------------------------------------------------------------------
// The safeguard check's rules and wording (FEAT-118, reworked by FEAT-123).
//
// Before any generated Python starts, the application reads it. These rules
// refuse what is never allowed and what is hidden. Websites, folders, and
// programs that can be read are not refused: `access.ts` shows them for
// approval. The reading itself is done by
// `packages/server/runtime/launcher/automate_safeguard.py`; a test keeps the
// two lists of rule names equal.
//
// THIS IS NOT A BOUNDARY. A source check lowers the chance of an accident and
// can be got around by a determined or unusual script. No sentence here may
// suggest otherwise (D03).
//
// Every sentence a person or the agent reads about a block is written here
// and nowhere else. None of it contains text from the generated code.
// ---------------------------------------------------------------------------

import { listInWords } from './access';

/**
 * The version of the rules. Raise it when they change what they find, so that
 * code they passed before is read again.
 */
export const ACCESS_RULES_VERSION = 1;

/** What generated code may not do. The order is the order rules are listed to people. */
export const SAFEGUARD_RULES = ['network_access', 'other_program', 'native_code', 'runtime_code', 'outside_path', 'hidden_route', 'protected_place', 'unreadable_code'] as const;
export type SafeguardRule = (typeof SAFEGUARD_RULES)[number];

/** One place in the code that breaks a rule. */
export interface SafeguardFinding {
  /** Relative to the code version's folder; never absolute. */
  readonly path: string;
  readonly line: number | null;
  readonly column: number | null;
  readonly rule: SafeguardRule;
  /** The matched entry from the application's own rule table, such as `subprocess`; never text from the script. */
  readonly name: string | null;
}

interface RuleWording {
  /** What the code tried to do, in plain words for a person. */
  readonly action: string;
  /** What the agent should do instead. */
  readonly instruction: string;
}

const WORDING: Readonly<Record<SafeguardRule, RuleWording>> = {
  network_access: { action: 'use a website without naming it clearly', instruction: 'Write every website as plain text in the code, at least up to the slash after its name, as in f"https://api.example.com/rates/{day}". Never take it from a file, a reply, or an environment variable. Use requests, urllib.request, or a pandas reader, with no proxy, no sockets, and nothing that waits for connections.' },
  other_program: { action: 'start a program that is hidden or can run other code', instruction: 'Do not start Python, a command shell, or another program that runs code, and never use shell=True or os.system. Name any other program as plain text, as the first item of a list, as in subprocess.run(["git", "--version"]). To test the script, import `main` from it and call it.' },
  native_code: { action: 'load code that is not Python', instruction: 'Do not load native libraries, for example with ctypes. Use the installed packages as they are.' },
  runtime_code: { action: 'build, load, or unpack code while it runs', instruction: 'Do not use the built-ins eval, exec, compile, or __import__, do not load modules by path or by a computed name, do not read pickle or marshal data, and do not write Python files. Write the code out and use ordinary imports. DataFrame.eval, DataFrame.query, and re.compile are fine.' },
  outside_path: { action: 'use a folder without naming it clearly', instruction: 'Build every path from AUTOMATE_INPUT_DIR, AUTOMATE_OUTPUT_DIR, or, in a test, tmp_path, and never go up with "..". Only when the request needs another folder, write that folder as plain text, as in Path.home() / "Downloads".' },
  hidden_route: { action: 'reach something in a roundabout way', instruction: 'Import each module by its own name and call its functions directly. Do not go through sys.modules, globals(), special double-underscore names, a computed name in getattr, or the copy of a module inside another library. Do not replace library functions outside tests, and do not give a file the name of a library.' },
  protected_place: { action: 'use a place Auto-Mate never allows', instruction: "Never use Auto-Mate's own folder, this computer's own web addresses such as localhost, places that keep passwords or keys, or folders whose programs start with the computer. Nobody can approve these, so do the task without them." },
  unreadable_code: { action: 'run a file Python cannot read', instruction: 'Fix the syntax error so Python can read the file.' },
};

/**
 * Say in plain words what a rule stops.
 *
 * @param rule A safeguard rule.
 * @returns A phrase that completes "tried to …", with no code or rule name.
 * @example describeSafeguardRule('native_code') // 'load code that is not Python'
 */
export function describeSafeguardRule(rule: SafeguardRule): string {
  return WORDING[rule].action;
}

/**
 * Tell the agent what to do instead of breaking a rule.
 *
 * @param rule A safeguard rule.
 * @returns Application-written text, safe to send to a provider.
 * @example safeguardInstruction('unreadable_code')
 */
export function safeguardInstruction(rule: SafeguardRule): string {
  return WORDING[rule].instruction;
}

/**
 * Word one finding for the checks report.
 *
 * @param finding The rule and the matched table entry.
 * @returns One sentence; it never repeats text from the generated code.
 * @example describeSafeguardFinding({ rule: 'native_code', name: 'ctypes' }) // 'This would load code that is not Python (ctypes), which Auto-Mate blocks.'
 */
export function describeSafeguardFinding(finding: Pick<SafeguardFinding, 'rule' | 'name'>): string {
  if (finding.rule === 'unreadable_code') return 'Python cannot read this file, so it could not be checked and will not be run.';
  return `This would ${WORDING[finding.rule].action}${finding.name ? ` (${finding.name})` : ''}, which Auto-Mate blocks.`;
}

/**
 * List the distinct rules a set of findings breaks.
 *
 * @param findings Findings in any order.
 * @returns Each broken rule once, in `SAFEGUARD_RULES` order.
 * @example safeguardRulesOf(findings) // ['network_access']
 */
export function safeguardRulesOf(findings: readonly Pick<SafeguardFinding, 'rule'>[]): SafeguardRule[] {
  return SAFEGUARD_RULES.filter((rule) => findings.some((finding) => finding.rule === rule));
}

/**
 * Word the request for another way after code was refused, for the person to edit before sending.
 *
 * @param rules The rules the last code broke.
 * @returns Two sentences, or an empty string when there were none.
 * @example findAnotherWay(['native_code']) // 'Find another way to do this. The last code tried to load code that is not Python.'
 */
export function findAnotherWay(rules: readonly SafeguardRule[]): string {
  return rules.length === 0 ? '' : `Find another way to do this. The last code tried to ${listInWords(rules.map(describeSafeguardRule))}.`;
}

/**
 * Tell a new attempt what the last one did wrong, in the application's words only.
 *
 * @param rules The rules the last code broke.
 * @returns Text safe to send to a provider, or null when there were none.
 * @example earlierRulesNote([]) // null
 */
export function earlierRulesNote(rules: readonly SafeguardRule[]): string | null {
  if (rules.length === 0) return null;
  return ['The application refused the code of an earlier attempt at this request, because it broke these rules. Do not break them again:', ...rules.map((rule) => `- It tried to ${describeSafeguardRule(rule)}. ${safeguardInstruction(rule)}`)].join('\n');
}

/** Shown before a person's first task and in Settings, word for word. */
export const UNRESTRICTED_RUN_NOTICE = "Auto-Mate writes small programs and runs them on your computer with the same access you have. It reads each one first, shows you the websites, other folders, other programs, and added libraries it will use, and refuses code that hides them. It can't see inside a library, and it can't contain a program: one that gets past the check could still read, change, or send your other files.";
/** Shown whenever a person approves a run, never folded away. */
export const UNRESTRICTED_RUN_REMINDER = "This runs on your computer with the same access you have. Auto-Mate checks it first, but can't contain it.";
/** What everyone in the invited pilot agrees to do. */
export const PILOT_RULES = Object.freeze([
  'This version is for invited people only.',
  'Use copies of your files, not the originals.',
  "Don't use confidential or personal data.",
  'Use your own AI key, preferably a new one made just for Auto-Mate, with a spending limit.',
] as const);
