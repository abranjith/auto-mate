import { describe, expect, it } from 'vitest';
import { ASSUMPTION_SOURCES, cleanStatedAssumptions, describeAssumptionSource, orderAssumptions, parseStatedAssumptions, type Assumption, type AssumptionSource } from '../../verification/assumptions';

const item = (source: AssumptionSource, answer = source as string, technical = false): Assumption => ({ source, question: null, answer, technical });

describe('describeAssumptionSource', () => {
  it.each([
    ['decided_by_app', 'Auto-Mate decided this'],
    ['stated_by_ai', 'The AI says it assumed this'],
    ['carried_over', 'Kept from an earlier run'],
    ['answered_by_you', 'You chose this'],
    ['as_of_date', 'The date this run uses'],
  ] as const)('%s reads "%s"', (source, label) => {
    expect(describeAssumptionSource(source)).toBe(label);
  });
  it('gives every source its own label', () => {
    expect(new Set(ASSUMPTION_SOURCES.map(describeAssumptionSource)).size).toBe(ASSUMPTION_SOURCES.length);
  });
});

describe('stated assumptions', () => {
  it('trims entries, drops blank ones, and keeps "not asked" apart from "none"', () => {
    expect(cleanStatedAssumptions(['  Empty regions are kept. ', ' \n ', 'b'])).toEqual(['Empty regions are kept.', 'b']);
    expect(cleanStatedAssumptions([])).toEqual([]);
    expect(cleanStatedAssumptions(undefined)).toBeNull();
  });
  it.each([
    [null, null], ['[]', []], ['["a","b"]', ['a', 'b']],
    ['{nope', null], ['{"a":1}', null], ['["a",1]', null],
  ])('reads the stored value %j as %j', (stored, expected) => {
    expect(parseStatedAssumptions(stored)).toEqual(expected);
  });
});

describe('orderAssumptions', () => {
  const ordered = [item('decided_by_app'), item('stated_by_ai'), item('carried_over'), item('answered_by_you'), item('as_of_date')];
  it.each([
    ['reversed', [4, 3, 2, 1, 0]],
    ['shuffled', [2, 0, 4, 1, 3]],
    ['already ordered', [0, 1, 2, 3, 4]],
  ])('gives one order for %s input', (_name, positions) => {
    expect(orderAssumptions(positions.map((position) => ordered[position]!))).toEqual(ordered);
  });
  it('returns an empty list for an empty list', () => {
    expect(orderAssumptions([])).toEqual([]);
  });
  it('keeps the given order of equal items and leaves its input alone', () => {
    const input = [item('answered_by_you', 'b'), item('decided_by_app', 'x'), item('answered_by_you', 'a')];
    expect(orderAssumptions(input).map(({ answer }) => answer)).toEqual(['x', 'b', 'a']);
    expect(input.map(({ answer }) => answer)).toEqual(['b', 'x', 'a']);
  });
  it('puts technical items last, whatever their source', () => {
    expect(orderAssumptions([item('decided_by_app', 'delimiter', true), item('as_of_date', 'date')]).map(({ answer }) => answer)).toEqual(['date', 'delimiter']);
  });
});
