import { describe, expect, it } from 'vitest';
import { artifactName } from '../../artifacts/artifact';
import { ARTIFACT_TYPES, describeArtifactType } from '../../artifacts/artifact-type';
import { RESULT_TYPE_GROUPS, RESULT_TYPE_GROUP_KEYS, isCalendarDate, isResultTypeGroup, resultDateBounds } from '../../artifacts/results-filter';
import { ValidationError } from '../../errors/index';

const NEW_YORK = 'America/New_York';
const HOUR = 3_600;

describe('type groups', () => {
  it('put every output type in exactly one group, under a name that is not its id', () => {
    const grouped = RESULT_TYPE_GROUP_KEYS.flatMap((key) => [...RESULT_TYPE_GROUPS[key].types]);
    expect([...grouped].sort()).toEqual([...ARTIFACT_TYPES].sort());
    for (const type of ARTIFACT_TYPES) expect(describeArtifactType(type)).not.toBe(type);
  });

  it('recognizes only its own keys', () => {
    expect(RESULT_TYPE_GROUP_KEYS.every(isResultTypeGroup)).toBe(true);
    for (const value of ['csv', '', 'toString', 'Tables', 1, null, undefined, ['tables']]) expect(isResultTypeGroup(value), String(value)).toBe(false);
  });
});

it.each([[{ title: 'Totals', filename: 'a.csv' }, 'Totals'], [{ title: null, filename: 'a.csv' }, 'a.csv'], [{ title: '', filename: 'a.csv' }, 'a.csv'], [{ title: ' \t', filename: 'a.csv' }, 'a.csv']])('names %o "%s"', (artifact, name) => {
  expect(artifactName(artifact)).toBe(name);
});

describe('isCalendarDate', () => {
  it.each(['2026-12-31', '2028-02-29', '0001-01-01', '9999-12-31'])('accepts %s', (date) => expect(isCalendarDate(date)).toBe(true));
  it.each(['2026-02-30', '2026-02-29', '2026-13-01', '2026-00-10', '2026-1-5', '', '2026-12-01T00:00', ' 2026-12-01', '12026-01-01'])('refuses "%s"', (date) => expect(isCalendarDate(date)).toBe(false));
});

describe('resultDateBounds', () => {
  const hours = (day: string) => { const { from, before } = resultDateBounds({ from: day, to: day, timeZone: NEW_YORK }); return (before! - from!) / HOUR; };

  it('covers a whole day in the person\'s own zone, also when the clocks change', () => {
    expect(resultDateBounds({ from: '2026-06-10', to: '2026-06-10', timeZone: NEW_YORK })).toEqual({ from: Date.UTC(2026, 5, 10, 4) / 1000, before: Date.UTC(2026, 5, 11, 4) / 1000 });
    expect([hours('2026-06-10'), hours('2026-11-01'), hours('2026-03-08')]).toEqual([24, 25, 23]);
  });

  it('gives one bound for one date, and none for none', () => {
    expect(resultDateBounds({ from: '2026-12-31', timeZone: 'UTC' })).toEqual({ from: Date.UTC(2026, 11, 31) / 1000 });
    expect(resultDateBounds({ to: '2026-12-31', timeZone: 'UTC' })).toEqual({ before: Date.UTC(2027, 0, 1) / 1000 });
    expect(resultDateBounds({ timeZone: 'UTC' })).toEqual({});
  });

  it('stays within what the server accepts at both ends of the calendar', () => {
    // A date field reports 0002-01-01 while the person is still typing 2026.
    expect(resultDateBounds({ from: '0002-01-01', to: '0002-01-01', timeZone: NEW_YORK })).toEqual({ from: 0, before: 0 });
    expect(resultDateBounds({ to: '9999-12-31', timeZone: 'UTC' })).toEqual({ before: 253_402_300_800 });
  });

  it.each(['2026-02-30', '2026-1-5', ''])('refuses "%s" at either end', (date) => {
    expect(() => resultDateBounds({ from: date, timeZone: 'UTC' })).toThrow(ValidationError);
    expect(() => resultDateBounds({ to: date, timeZone: 'UTC' })).toThrow(ValidationError);
  });

  it('refuses a last day before the first', () => {
    expect(() => resultDateBounds({ from: '2026-12-02', to: '2026-12-01', timeZone: 'UTC' })).toThrow('Choose an end date on or after the start date.');
  });
});
