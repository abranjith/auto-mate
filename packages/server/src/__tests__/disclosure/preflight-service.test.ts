import { describe, expect, it, vi } from 'vitest';
import { ERROR_CODES, type TableProfile } from '@automate/core';
import { PreflightService } from '../../disclosure/preflight-service';

const KEYS = ['a', 'b', 'c', 'd', 'e'].map((name) => `0:${name}:ambiguous_date_format`);

/** One table with an ambiguous date column per name: each raises one question. */
function table(names: readonly string[]): TableProfile {
  return {
    sheetName: null, sheetIndex: 0, isHidden: false, rowCount: 10, rowCountExact: true, columnCount: names.length, hasHeader: true, headerRowIndex: 0, delimiter: ',', dialect: null,
    raggedRowCount: 0, blankRowCount: 0, mergedCellCount: 0, formulaCellCount: 0, sampleRows: [],
    notes: names.map((column) => ({ code: 'ambiguous_date_format' as const, column, formats: ['DD/MM', 'MM/DD'] })),
    columns: names.map((name, position) => ({ position, name, originalName: null, inferredType: 'date' as const, typeConfidence: 1, isMixedType: false, nullCount: 0, blankCount: 0, valueCount: 10, distinctCount: 2, isHighCardinality: false, stats: null, topValues: null })),
  };
}
function setup(names = ['a', 'b', 'c', 'd', 'e'], prior: Record<string, string> = {}) {
  const open = vi.fn();
  const service = new PreflightService({ getDisclosureSource: () => ({ profiles: [table(names)] }) } as never, { priorAnswersForTask: () => new Map(Object.entries(prior)), open } as never);
  return { service, open };
}
const choose = (keys: readonly string[], choice = 'DD/MM') => keys.map((findingKey) => ({ findingKey, choice }));
const answers = (rows: readonly { findingKey?: string | null; answer?: string | null; answerSource?: string | null }[]) => rows.map(({ findingKey, answer, answerSource }) => [findingKey, answer, answerSource]);

describe('PreflightService.resolveDecisions', () => {
  it('stores three required answers and two defaults for five questions', () => {
    const resolved = setup().service.resolveDecisions([1], choose(KEYS.slice(0, 3), 'MM/DD'));
    expect(answers(resolved)).toEqual([...KEYS.slice(0, 3).map((key) => [key, 'MM/DD', 'user']), [KEYS[3], 'DD/MM', 'default'], [KEYS[4], 'DD/MM', 'default']]);
    expect(resolved[4]).toMatchObject({ impact: 'meaning', promptText: 'How should dates in e be interpreted?', rationale: expect.any(String), proposedDefault: 'DD/MM' });
  });

  it('stores a changed optional choice as the person\'s own', () => {
    const resolved = setup().service.resolveDecisions([1], [...choose(KEYS.slice(0, 3)), { findingKey: KEYS[4]!, choice: 'MM/DD' }]);
    expect(answers(resolved).slice(3)).toEqual([[KEYS[3], 'DD/MM', 'default'], [KEYS[4], 'MM/DD', 'user']]);
  });

  it('adds nothing when there are exactly three questions', () => {
    expect(answers(setup(['a', 'b', 'c']).service.resolveDecisions([1], choose(KEYS.slice(0, 3))))).toEqual(KEYS.slice(0, 3).map((key) => [key, 'DD/MM', 'user']));
  });

  it('keeps an earlier change on a retry, and lets a new choice replace it', () => {
    const { service } = setup(undefined, Object.fromEntries(KEYS.map((key) => [key, 'MM/DD'])));
    expect(answers(service.resolveDecisions([1], [], 4))).toEqual(KEYS.map((key) => [key, 'MM/DD', 'seeded']));
    expect(answers(service.resolveDecisions([1], choose([KEYS[4]!]), 4)).at(-1)).toEqual([KEYS[4], 'DD/MM', 'user']);
  });

  it('uses the default when an earlier optional answer is no longer offered, and still refuses it for a required one', () => {
    expect(answers(setup(undefined, { [KEYS[4]!]: 'old' }).service.resolveDecisions([1], choose(KEYS.slice(0, 3)), 4)).at(-1)).toEqual([KEYS[4], 'DD/MM', 'default']);
    expect(() => setup(['a'], { [KEYS[0]!]: 'old' }).service.resolveDecisions([1], [], 4)).toThrow(expect.objectContaining({ code: ERROR_CODES.CLARIFICATION_INVALID_ANSWER }));
  });

  it.each([
    ['an unknown key', [...choose(KEYS.slice(0, 3)), { findingKey: '0:z:ambiguous_date_format', choice: 'DD/MM' }], ERROR_CODES.CLARIFICATION_INVALID_ANSWER],
    ['an option not offered for a required choice', [...choose(KEYS.slice(0, 2)), { findingKey: KEYS[2]!, choice: 'YYYY' }], ERROR_CODES.CLARIFICATION_INVALID_ANSWER],
    ['an option not offered for an optional choice', [...choose(KEYS.slice(0, 3)), { findingKey: KEYS[3]!, choice: 'YYYY' }], ERROR_CODES.CLARIFICATION_INVALID_ANSWER],
    ['a missing required choice', choose(KEYS.slice(0, 2)), ERROR_CODES.PREFLIGHT_DECISION_REQUIRED],
  ])('refuses %s', (_name, submitted, code) => {
    expect(() => setup().service.resolveDecisions([1], submitted)).toThrow(expect.objectContaining({ code }));
  });

  it('names only the required question that is missing, not the optional ones', () => {
    expect(() => setup().service.resolveDecisions([1], choose(KEYS.slice(0, 2)))).toThrow(/dates in c be interpreted\?\.$/);
  });

  it('persists every answer in one answered batch, and nothing for a file without questions', () => {
    const { service, open } = setup();
    service.persist(8, service.resolveDecisions([1], choose(KEYS.slice(0, 3))));
    expect(open).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ executionId: 8, source: 'preflight', status: 'answered', questions: expect.objectContaining({ length: 5 }) }), undefined);
    service.persist(8, []);
    expect(open).toHaveBeenCalledOnce();
  });
});
