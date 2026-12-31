// ---------------------------------------------------------------------------
// Assumptions (FEAT-117 TASK-001): the choices behind a run, in the words a
// person reads before approving it. Each one names who made it, because "the
// AI says it assumed this" and "you chose this" ask for different attention.
//
// Answers written by the AI or the person are untrusted text: render them as
// text, never put them in a log, and never put them in a prompt from here.
// ---------------------------------------------------------------------------

/** Who made a choice, in the order a person should look at them: what they did not decide comes first. */
export const ASSUMPTION_SOURCES = ['decided_by_app', 'stated_by_ai', 'carried_over', 'answered_by_you', 'as_of_date'] as const;

/** Who made a choice. */
export type AssumptionSource = (typeof ASSUMPTION_SOURCES)[number];

/** One choice behind a run. */
export interface Assumption {
  readonly source: AssumptionSource;
  /** What was asked. `null` for something the AI stated without being asked. */
  readonly question: string | null;
  readonly answer: string;
  /** True for a fact about the file format that only matters with technical details on. */
  readonly technical: boolean;
}

const SOURCE_LABELS: Readonly<Record<AssumptionSource, string>> = {
  decided_by_app: 'Auto-Mate decided this',
  stated_by_ai: 'The AI says it assumed this',
  carried_over: 'Kept from an earlier run',
  answered_by_you: 'You chose this',
  as_of_date: 'The date this run uses',
};

/** How many assumptions the AI may state. */
export const MAX_STATED_ASSUMPTIONS = 10;
/** The longest assumption the AI may state, in characters. */
export const MAX_ASSUMPTION_CHARS = 300;

/**
 * Tidy what the AI stated: outer spaces removed, blank entries dropped.
 *
 * @param stated The entries as sent, or undefined when the AI left the field out.
 * @returns The entries, or null when it was not answered, which is not the same as none.
 * @example cleanStatedAssumptions([' Empty regions are kept. ', ' ']) // ['Empty regions are kept.']
 */
export function cleanStatedAssumptions(stated: readonly string[] | undefined): string[] | null {
  return stated === undefined ? null : stated.map((entry) => entry.trim()).filter((entry) => entry !== '');
}

/**
 * Read stored assumptions.
 *
 * @param stored A JSON list, or null when the AI was not asked.
 * @returns The entries, or null when there is no readable record.
 * @example parseStatedAssumptions('["a"]') // ['a']
 */
export function parseStatedAssumptions(stored: string | null): string[] | null {
  if (stored === null) return null;
  try {
    const value: unknown = JSON.parse(stored);
    return Array.isArray(value) && value.every((entry) => typeof entry === 'string') ? value : null;
  } catch { return null; }
}

/**
 * Say in plain words who made a choice.
 *
 * @param source Who made it.
 * @returns A short label.
 * @example describeAssumptionSource('answered_by_you') // 'You chose this'
 */
export function describeAssumptionSource(source: AssumptionSource): string {
  return SOURCE_LABELS[source];
}

/** Sort position of one choice: technical items after every other one, then by source. */
function rank(assumption: Assumption): number {
  return (assumption.technical ? ASSUMPTION_SOURCES.length : 0) + ASSUMPTION_SOURCES.indexOf(assumption.source);
}

/**
 * Put choices in the order a person reads them: made by the app, stated by the
 * AI, carried over, answered by the person, then the as-of date. Technical
 * items come last. Items of equal rank keep the order they were given in.
 *
 * @param assumptions The choices, in any order. Not changed.
 * @returns A new, sorted array.
 * @example orderAssumptions([yours, theApps])[0] // theApps
 */
export function orderAssumptions(assumptions: readonly Assumption[]): Assumption[] {
  return [...assumptions].sort((left, right) => rank(left) - rank(right));
}
