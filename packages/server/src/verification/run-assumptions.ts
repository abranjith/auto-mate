// ---------------------------------------------------------------------------
// The choices behind a run (FEAT-117 TASK-004), for the person who approves it.
//
// Built from STORED ROWS ONLY — no probe, no clock, no filesystem — because the
// list is part of the intent an approval is bound to: the same rows must always
// give the same list. A record that is missing is said to be missing; it is
// never shown as "nothing was assumed".
//
// Answers and statements are the person's or the AI's own text: nothing here
// logs them, and nothing here goes back into a prompt.
// ---------------------------------------------------------------------------

import {
  buildTableIndex,
  classifyFindings,
  describeAsOf,
  describeDefaultValue,
  evaluateRules,
  orderAssumptions,
  parseFindingKey,
  parseLibraryQuestionKey,
  parseStatedAssumptions,
  rekeyRules,
  type AsOf,
  type Assumption,
  type AssumptionSource,
  type FindingOption,
  type InputContract,
  type RecordedRule,
  type TableIndexEntry,
} from '@automate/core';
import type { ClarificationQuestionRow, ClarificationWithQuestions } from '../db/repositories/clarification-repository';

/** Shown when the run's version was finalized before the AI was asked. */
export const AI_NOT_ASKED_NOTE = 'The AI was not asked what it assumed for this run, so there may be more than is listed here.';
/** Shown when the saved task behind a run no longer exists. */
export const SAVED_CHOICES_GONE_NOTE = "The saved task was deleted, so the choices it recorded can't be listed any more.";

type SourceInput = Parameters<typeof buildTableIndex>[0][number];

/** The stored rows a run's choices are read from. */
export interface AssumptionRows {
  readonly inputs: readonly SourceInput[];
  /** `code_version.assumptions`: a JSON list, or null when the AI was not asked. */
  readonly stated: string | null;
  readonly asOf: AsOf | null;
  /** For a run that generated code: the questions this run asked. */
  readonly clarifications: readonly ClarificationWithQuestions[];
  /** For a run of saved code: what the revision recorded, or null when it was deleted. Undefined for generated code. */
  readonly savedContract?: InputContract | null;
}

/** What the gate shows about the choices behind a run. */
export interface RunAssumptions { readonly assumptions: Assumption[]; readonly assumptionsNote: string | null }

const SOURCE_OF_ANSWER: Readonly<Record<string, AssumptionSource>> = { user: 'answered_by_you', seeded: 'carried_over', default: 'decided_by_app' };

/** The label a person reads for a stored value, or their own words exactly. */
function readable(value: string, options: string | null): string {
  const offered = options === null ? [] : (JSON.parse(options) as FindingOption[]);
  return offered.find((option) => option.value === value)?.label ?? value;
}

/** One question as a choice. Without an answer, the app went ahead with the proposed default. */
function fromQuestion(question: ClarificationQuestionRow): Assumption {
  const source = question.answer === null ? 'decided_by_app' : SOURCE_OF_ANSWER[question.answerSource ?? 'default'] ?? 'decided_by_app';
  return { source, question: question.promptText, answer: readable(question.answer ?? question.proposedDefault, question.options), technical: false };
}

/** The questions of this run that led to a choice. A cancelled or interrupted one led to none, and an added library is shown with what the code uses. */
function fromQuestions({ clarifications }: AssumptionRows): Assumption[] {
  return clarifications.filter(({ status }) => status === 'answered' || status === 'declined').flatMap(({ questions }) => questions.filter(({ findingKey }) => !parseLibraryQuestionKey(findingKey)).map(fromQuestion));
}

/** Facts the reader detected, such as the delimiter. With several files, each names its file. */
function fromFormat(index: readonly TableIndexEntry[], inputs: readonly SourceInput[]): Assumption[] {
  const labels = new Map(inputs.map(({ position, label }) => [position, label]));
  return classifyFindings(index.map(({ table }) => table)).defaults.filter(({ demoted }) => !demoted).map((item) => {
    const entry = index[parseFindingKey(item.findingKey).profileIndex];
    const file = inputs.length > 1 && entry ? ` (${labels.get(entry.inputPosition)})` : '';
    return { source: 'decided_by_app', question: `${item.label}${file}`, answer: describeDefaultValue(item), technical: true };
  });
}

/** What a saved task recorded, as far as it applies to this file. */
function fromSavedTask(contract: InputContract, index: readonly TableIndexEntry[]): Assumption[] {
  const { required, demoted } = classifyFindings(index.map(({ table }) => table));
  const findings = [...required, ...demoted];
  const answerOf = (rule: RecordedRule): string => {
    const [key, value] = Object.entries(rekeyRules([rule], index, findings))[0] ?? [];
    return findings.find(({ findingKey }) => findingKey === key)?.options.find((option) => option.value === value)?.label ?? rule.answer;
  };
  const kept = (question: string, answer: string): Assumption => ({ source: 'carried_over', question, answer, technical: false });
  return [...evaluateRules(contract.rules, findings, index).applied.map((rule) => kept(rule.question, answerOf(rule))), ...contract.notes.map((note) => kept(note.question, note.answer))];
}

/**
 * List the choices behind a run, in the order a person reads them.
 *
 * @param rows The stored rows of this run.
 * @returns The choices, and a sentence when the list may be incomplete.
 * @example assembleRunAssumptions(rows).assumptionsNote // null when every record exists
 */
export function assembleRunAssumptions(rows: AssumptionRows): RunAssumptions {
  const index = buildTableIndex(rows.inputs);
  const stated = parseStatedAssumptions(rows.stated);
  const chosen = rows.savedContract === undefined ? [...fromQuestions(rows), ...fromFormat(index, rows.inputs)] : rows.savedContract === null ? [] : fromSavedTask(rows.savedContract, index);
  const assumptions = orderAssumptions([
    ...chosen,
    ...(stated ?? []).map((answer): Assumption => ({ source: 'stated_by_ai', question: null, answer, technical: false })),
    ...(rows.asOf ? [{ source: 'as_of_date' as const, question: null, answer: describeAsOf(rows.asOf), technical: false }] : []),
  ]);
  const notes = [rows.savedContract === null ? SAVED_CHOICES_GONE_NOTE : null, stated === null ? AI_NOT_ASKED_NOTE : null].filter((note) => note !== null);
  return { assumptions, assumptionsNote: notes.join(' ') || null };
}
