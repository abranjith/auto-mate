import { afterEach, describe, expect, it } from 'vitest';
import { ApprovalIntentMismatchError, buildInputContract, buildIntentDigest, type TableProfile } from '@automate/core';
import { AI_NOT_ASKED_NOTE, SAVED_CHOICES_GONE_NOTE, assembleRunAssumptions, type AssumptionRows } from '../../verification/run-assumptions';
import type { ClarificationQuestionRow, ClarificationWithQuestions } from '../../db/repositories/clarification-repository';
import type { VerificationHarness, VerificationHarnessOptions } from '../support/verification-harness';
import { createVerificationHarness } from '../support/verification-harness';
import { PRODUCING, acceptedHarness, forgetApprovals, reuseServices, stageSimilar } from '../support/reuse-harness';

/** One table; every name in `dates` is a column whose dates read either way round. */
function table(dates: readonly string[] = [], delimiter: string | null = null): TableProfile {
  return {
    sheetName: null, sheetIndex: 0, isHidden: false, rowCount: 10, rowCountExact: true, columnCount: dates.length, hasHeader: true, headerRowIndex: 0, delimiter, dialect: null,
    raggedRowCount: 0, blankRowCount: 0, mergedCellCount: 0, formulaCellCount: 0, sampleRows: [],
    notes: dates.map((column) => ({ code: 'ambiguous_date_format' as const, column, formats: ['DD/MM', 'MM/DD'] })),
    columns: dates.map((name, position) => ({ position, name, originalName: null, inferredType: 'date' as const, typeConfidence: 1, isMixedType: false, nullCount: 0, blankCount: 0, valueCount: 10, distinctCount: 2, isHighCardinality: false, stats: null, topValues: null })),
  };
}
const file = (position: number, tables: readonly TableProfile[]) => ({ position, inputName: `upload-${position}.csv`, label: `file ${position}.csv`, format: 'csv' as const, sourceSha256: 'a'.repeat(64), tables });
const question = (promptText: string, over: Partial<ClarificationQuestionRow> = {}): ClarificationQuestionRow => ({ id: 1, clarificationId: 1, position: 0, findingKey: null, impact: 'meaning', promptText, rationale: '', options: JSON.stringify([{ value: 'keep', label: 'Keep every row' }, { value: 'drop', label: 'Drop empty rows' }]), proposedDefault: 'keep', answer: null, answerSource: null, answeredAt: null, followUpOfQuestionId: null, ...over } as ClarificationQuestionRow);
const batch = (status: string, ...questions: ClarificationQuestionRow[]) => ({ id: 1, status, source: 'agent', questions }) as unknown as ClarificationWithQuestions;
const build = (over: Partial<AssumptionRows> = {}) => assembleRunAssumptions({ inputs: [file(0, [table()])], stated: '[]', asOf: null, clarifications: [], ...over });
const AS_OF = { at: 1, date: '2026-09-25', timeZone: 'UTC', source: 'now' as const };

describe('assembleRunAssumptions, for code written in this run', () => {
  it('lists one choice from every source, in reading order', () => {
    const { assumptions, assumptionsNote } = build({
      inputs: [file(0, [table([], '\t')])], stated: '["Refunds count as negative."]', asOf: AS_OF,
      clarifications: [batch('answered', question('Mine?', { answer: 'drop', answerSource: 'user' }), question('Earlier?', { answer: 'drop', answerSource: 'seeded' }), question('Default?', { answer: 'keep', answerSource: 'default' }))],
    });
    expect(assumptions).toEqual([
      { source: 'decided_by_app', question: 'Default?', answer: 'Keep every row', technical: false },
      { source: 'stated_by_ai', question: null, answer: 'Refunds count as negative.', technical: false },
      { source: 'carried_over', question: 'Earlier?', answer: 'Drop empty rows', technical: false },
      { source: 'answered_by_you', question: 'Mine?', answer: 'Drop empty rows', technical: false },
      { source: 'as_of_date', question: null, answer: expect.stringMatching(/^As of .*2026 · UTC$/), technical: false },
      { source: 'decided_by_app', question: 'Detected delimiter', answer: 'Tab', technical: true },
    ]);
    expect(assumptionsNote).toBeNull();
  });

  it('gives an empty list and no note only when every record exists and is empty', () => {
    expect(build()).toEqual({ assumptions: [], assumptionsNote: null });
  });

  it.each([['no record', null], ['an unreadable record', '{']])('says the AI was not asked for %s', (_name, stated) => {
    expect(build({ stated })).toEqual({ assumptions: [], assumptionsNote: AI_NOT_ASKED_NOTE });
  });

  it('shows the proposed default for a declined question', () => {
    expect(build({ clarifications: [batch('declined', question('Empty rows?'))] }).assumptions).toEqual([{ source: 'decided_by_app', question: 'Empty rows?', answer: 'Keep every row', technical: false }]);
  });

  it.each(['cancelled', 'interrupted', 'pending'])('does not list a %s question, which led to no choice', (status) => {
    expect(build({ clarifications: [batch(status, question('Empty rows?'))] }).assumptions).toEqual([]);
  });

  it('keeps an answer in the person\'s own words exactly, and lists a follow-up once', () => {
    const own = '  Only "North" & <South> ';
    const { assumptions } = build({ clarifications: [batch('answered', question('Which?', { answer: own, answerSource: 'user' })), batch('answered', question('Which South?', { id: 2, options: null, answer: 'Both', answerSource: 'user', followUpOfQuestionId: 1 }))] });
    expect(assumptions.map(({ question: asked, answer }) => [asked, answer])).toEqual([['Which?', own], ['Which South?', 'Both']]);
  });

  it('names the file of a detected fact only when there are several', () => {
    expect(build({ inputs: [file(1, [table([], ';')]), file(0, [table([], ',')])] }).assumptions.map(({ question: asked, answer }) => [asked, answer])).toEqual([['Detected delimiter (file 0.csv)', ','], ['Detected delimiter (file 1.csv)', ';']]);
  });
});

describe('assembleRunAssumptions, for saved code', () => {
  const rule = (column: string, answer = 'MM/DD') => ({ inputPosition: 0, table: { kind: 'only' as const }, column, kind: 'ambiguous_date_format', answer, question: `Dates in ${column}?` });
  const contract = buildInputContract({ inputs: [file(0, [table(['a', 'b'])])], declaredInputs: [], answeredFindings: [rule('a'), rule('b')], notes: [{ question: 'Refunds?', answer: 'Leave them out' }] });

  it('lists applied rules, notes, and the copied AI assumptions, and leaves out a rule this file does not need', () => {
    const { assumptions, assumptionsNote } = build({ savedContract: contract, stated: '["Kept."]', inputs: [file(0, [table(['a'], ',')])] });
    expect(assumptions.map(({ source, question: asked }) => [source, asked])).toEqual([['stated_by_ai', null], ['carried_over', 'Dates in a?'], ['carried_over', 'Refunds?']]);
    expect(assumptions[1]!.answer).toBe('MM/DD');
    expect(assumptionsNote).toBeNull();
  });

  it('lists a rule past the question limit too', () => {
    const names = ['a', 'b', 'c', 'd', 'e'];
    const wide = buildInputContract({ inputs: [file(0, [table(names)])], declaredInputs: [], answeredFindings: names.map((name) => rule(name)) });
    expect(build({ savedContract: wide, inputs: [file(0, [table(names)])] }).assumptions).toHaveLength(5);
  });

  it('says so when the saved task was deleted, and still lists what the version kept', () => {
    expect(build({ savedContract: null, stated: '["Kept."]' })).toEqual({ assumptions: [expect.objectContaining({ answer: 'Kept.' })], assumptionsNote: SAVED_CHOICES_GONE_NOTE });
    expect(build({ savedContract: null, stated: null }).assumptionsNote).toBe(`${SAVED_CHOICES_GONE_NOTE} ${AI_NOT_ASKED_NOTE}`);
  });
});

describe('the gate', () => {
  const harnesses: VerificationHarness[] = [];
  afterEach(async () => { await Promise.all(harnesses.splice(0).map((h) => h.dispose())); });
  async function atGate(options: VerificationHarnessOptions = {}) {
    const h = await createVerificationHarness({ onApproved: () => undefined, finalize: { assumptions: ['Refunds count as negative.'] }, ...options });
    harnesses.push(h);
    expect((await h.runToGate()).status).toBe('awaiting_approval');
    return h;
  }

  it('lists the stored choices and gives the same digest twice', async () => {
    const h = await atGate();
    h.repos.clarifications.open({ executionId: h.execution.id, source: 'preflight', status: 'answered', questions: [{ findingKey: '0:region:ambiguous_date_format', impact: 'meaning', promptText: 'Which order?', rationale: '', options: [{ value: 'd', label: 'Day first' }], proposedDefault: 'd', answer: 'd', answerSource: 'default' }] });
    const first = h.intents.buildRunIntent(h.execution.id);
    expect(first.intent.assumptions).toEqual(expect.arrayContaining([expect.objectContaining({ source: 'decided_by_app', question: 'Which order?', answer: 'Day first' }), expect.objectContaining({ source: 'stated_by_ai', answer: 'Refunds count as negative.' })]));
    expect(first.intent.assumptionsNote).toBeNull();
    expect(h.intents.buildRunIntent(h.execution.id).intentDigest).toBe(first.intentDigest);
  });

  it('still lets a run that waited since before the change be approved and run', async () => {
    const h = await atGate({ finalize: {}, pythonRuns: [{}, {}, PRODUCING] });
    expect(h.intents.buildRunIntent(h.execution.id).intent.assumptionsNote).toBe(AI_NOT_ASKED_NOTE);
    await expect(h.approve()).resolves.toMatchObject({ outcome: 'approved' });
    await h.scriptRun.run(h.execution.id, new AbortController().signal);
    expect(h.repos.scriptRuns.getByExecution(h.execution.id)).toMatchObject({ status: 'succeeded' });
  });

  it('refuses a decision on assumptions that are not the ones stored', async () => {
    const h = await atGate();
    const { intent } = h.intents.buildRunIntent(h.execution.id);
    const shown = buildIntentDigest({ ...intent, assumptions: intent.assumptions.map((item) => (item.source === 'stated_by_ai' ? { ...item, answer: 'Something else.' } : item)) });
    await expect(h.approval.decide(h.execution.id, { intentDigest: shown, decision: 'approved', acknowledgedWarnings: true })).rejects.toBeInstanceOf(ApprovalIntentMismatchError);
    expect(h.approved).toEqual([]);
  });

  it('says the choices are gone once the saved task behind a waiting run is deleted', async () => {
    const h = await acceptedHarness({ finalize: { assumptions: ['Kept.'] } });
    harnesses.push(h);
    const s = reuseServices(h);
    const saved = s.save.save(h.execution.id, { name: 'Totals' });
    forgetApprovals(h);
    const upload = await stageSimilar(h);
    const checked = s.compatibility.checkStaged(saved.template.id, { uploadIds: [upload.id], timeZone: 'UTC' });
    const { execution } = s.runs.start(saved.template.id, { uploadIds: [upload.id], compatibilityDigest: checked.digest, asOf: checked.asOf, timeZone: 'UTC' });
    await h.settledPhases(execution.id);
    expect(h.intents.buildRunIntent(execution.id).intent.assumptionsNote).toBeNull();
    s.templates.delete(saved.template.id);
    const { intent } = h.intents.buildRunIntent(execution.id);
    expect(intent.assumptionsNote).toBe(SAVED_CHOICES_GONE_NOTE);
    expect(intent.assumptions).toContainEqual(expect.objectContaining({ source: 'stated_by_ai', answer: 'Kept.' }));
  });
});
