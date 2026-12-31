// ---------------------------------------------------------------------------
// The safeguard check's rules and wording (FEAT-118).
//
// Before any generated Python starts, the application reads it and refuses to
// start code that breaks one of these rules. The reading itself is done by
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

/** What generated code may not do. The order is the order rules are listed to people. */
export const SAFEGUARD_RULES = ['network_access', 'other_program', 'native_code', 'runtime_code', 'outside_path', 'unreadable_code'] as const;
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
  network_access: { action: 'use the network', instruction: 'Do not use the network or import a networking library. Work only from the input files.' },
  other_program: { action: 'start another program', instruction: 'Do not start another program or process. To test the script, import `main` from it and call it.' },
  native_code: { action: 'load code that is not Python', instruction: 'Do not load native libraries, for example with ctypes. Use the installed packages as they are.' },
  runtime_code: { action: 'build and run new code while it runs', instruction: 'Do not use the built-ins eval, exec, compile, or __import__, and do not load modules by path or by a computed name. Write the code out and use ordinary imports. DataFrame.eval, DataFrame.query, and re.compile are fine.' },
  outside_path: { action: "use a place outside this run's own folders", instruction: 'Do not name an absolute path, a home folder, or a system folder, even in a test. Build every path from AUTOMATE_INPUT_DIR, AUTOMATE_OUTPUT_DIR, or, in a test, tmp_path.' },
  unreadable_code: { action: 'run a file Python cannot read', instruction: 'Fix the syntax error so Python can read the file.' },
};

/**
 * Say in plain words what a rule stops.
 *
 * @param rule A safeguard rule.
 * @returns A phrase that completes "tried to …", with no code or rule name.
 * @example describeSafeguardRule('other_program') // 'start another program'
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
 * @example describeSafeguardFinding({ rule: 'other_program', name: 'subprocess' }) // 'This would start another program (subprocess), which Auto-Mate blocks.'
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

/** Shown before a person's first task and in Settings, word for word. */
export const UNRESTRICTED_RUN_NOTICE = "Auto-Mate writes small programs and runs them on your computer with the same access you have. It checks each one first and stops the ones that try something risky, but it can't contain them. A program that gets past the check could still read, change, or send your other files.";
/** Shown whenever a person approves a run, never folded away. */
export const UNRESTRICTED_RUN_REMINDER = "This runs on your computer with the same access you have. Auto-Mate checks it first, but can't contain it.";
/** What everyone in the invited pilot agrees to do. */
export const PILOT_RULES = Object.freeze([
  'This version is for invited people only.',
  'Use copies of your files, not the originals.',
  "Don't use confidential or personal data.",
  'Use your own AI key, preferably a new one made just for Auto-Mate, with a spending limit.',
] as const);
