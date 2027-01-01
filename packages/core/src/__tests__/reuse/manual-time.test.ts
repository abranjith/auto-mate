import { describe, expect, it } from 'vitest';
import { MANUAL_MINUTES_MAX, describeManualTime, manualTimeInput, toManualMinutes } from '../../reuse/index';

describe('toManualMinutes', () => {
  it.each([
    ['1.5', 'hours', 90], ['1,5', 'hours', 90], ['.5', 'hours', 30], [' 45 ', 'minutes', 45], ['1', 'minutes', 1], ['0.5', 'minutes', 1],
    ['100', 'hours', MANUAL_MINUTES_MAX], ['6000', 'minutes', MANUAL_MINUTES_MAX], ['0.33', 'hours', 20], ['', 'minutes', null], ['   ', 'hours', null],
  ] as const)('reads "%s" %s as %s', (text, unit, minutes) => expect(toManualMinutes(text, unit)).toEqual({ ok: true, minutes }));

  it.each([
    ['0.2', 'minutes'], ['0', 'hours'], ['-5', 'minutes'], ['101', 'hours'], ['100.01', 'hours'], ['6001', 'minutes'], ['soon', 'hours'], ['1,000', 'minutes'], ['1.5.2', 'hours'], ['1e3', 'minutes'], ['.', 'hours'], ['5.', 'hours'], ['2 hours', 'hours'], ['9'.repeat(400), 'minutes'],
  ] as const)('refuses "%s" %s with one plain sentence', (text, unit) => expect(toManualMinutes(text, unit)).toEqual({ ok: false, problem: 'Enter a number such as 45 or 1.5, for a time from 1 minute to 100 hours.' }));
});

it.each([[1, '1 minute'], [45, '45 minutes'], [60, '1 hour'], [61, '1 hour 1 minute'], [150, '2 hours 30 minutes'], [6_000, '100 hours'], [0, '0 minutes']])('describes %i minutes', (minutes, words) => expect(describeManualTime(minutes)).toBe(words));

it.each([[null, '', 'minutes'], [1, '1', 'minutes'], [59, '59', 'minutes'], [60, '1', 'hours'], [75, '1.25', 'hours'], [100, '100', 'minutes'], [150, '2.5', 'hours'], [6_000, '100', 'hours']] as const)('turns %s stored minutes back into what a person would type', (minutes, text, unit) => {
  expect(manualTimeInput(minutes)).toEqual({ text, unit });
  expect(toManualMinutes(text, unit)).toEqual({ ok: true, minutes });
});
