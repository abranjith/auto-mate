import { Value } from '@sinclair/typebox/value';
import { describe, expect, it } from 'vitest';
import { CHECK_FIRST_REASONS, SavedStartSchema, describeEarlierApproval, describeSavedStart, formatDay, type SavedStart } from '../../reuse/saved-start';

const APPROVED = '2027-01-01T12:00:00.000Z';
const ready: SavedStart = { ready: true, approvedAt: APPROVED, reason: null, access: [] };

describe('describeSavedStart', () => {
  it('says approved code starts at once, and when it was approved', () => {
    expect(describeSavedStart(ready)).toBe("You approved this code on 1 January 2027 and it hasn't changed. It runs as soon as you start it. Nothing is sent to the AI.");
  });
  it.each([
    ['runtime_changed', 'Python or a library changed'],
    ['rules_changed', "Auto-Mate's checks changed"],
    ['runtime_unknown', 'Python is not ready yet'],
    ['not_approved', 'Auto-Mate has no approval of this exact code'],
  ] as const)('says why it is checked first: %s', (reason, why) => {
    expect(describeSavedStart({ ready: false, approvedAt: null, reason, access: null })).toBe(`This will be checked first, because ${why}. Then it waits for your go-ahead. Nothing is sent to the AI.`);
  });
  it('never claims an approval it has no date for', () => {
    expect(describeSavedStart({ ...ready, approvedAt: null })).toContain('checked first');
  });
});

describe('describeEarlierApproval', () => {
  it('names the day, in words', () => {
    expect(formatDay(APPROVED)).toBe('1 January 2027');
    expect(describeEarlierApproval(APPROVED)).toBe('Not checked again. You approved this exact code on 1 January 2027.');
  });
});

describe('SavedStartSchema', () => {
  it('accepts every reason and nothing unknown', () => {
    for (const reason of [null, ...CHECK_FIRST_REASONS]) expect(Value.Check(SavedStartSchema, { ...ready, reason })).toBe(true);
    expect(Value.Check(SavedStartSchema, { ...ready, reason: 'other' })).toBe(false);
    expect(Value.Check(SavedStartSchema, { ...ready, digest: 'x' })).toBe(false);
  });
});
