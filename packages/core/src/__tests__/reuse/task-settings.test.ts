// FEAT-121 TASK-003: the settings a script declares, and the values a run uses.
import { describe, expect, it } from 'vitest';
import { RevisionIntegrityError } from '../../errors/reuse-errors';
import { describeRunSettings, describeSettingRange, effectiveSettings, formatSettingValue, parseDeclaredSettings, resolveSettingValues, settingProblem, settingsEnvironment, validateDeclaredSettings, type DeclaredSetting, type SettingArgs } from '../../reuse/task-settings';

const months: SettingArgs = { name: 'months', label: 'Older than', kind: 'number', default: 6, min: 1, max: 60, integer: true, unit: 'months' };
const region: SettingArgs = { name: 'region', label: 'Region', kind: 'choice', default: 'zürich', options: [{ value: 'zürich', label: 'Zürich 😀' }, { value: 'all', label: 'Every region' }] };
const totals: SettingArgs = { name: 'totals', label: 'Add a total row', kind: 'yes_no', default: false };
const rate: SettingArgs = { name: 'rate', label: 'Rate', kind: 'number', default: 0, min: -1.5, max: 2.5 };
const ALL = validateDeclaredSettings([months, region, totals, rate]);
const [MONTHS, REGION, TOTALS, RATE] = ALL as [DeclaredSetting, DeclaredSetting, DeclaredSetting, DeclaredSetting];

describe('validateDeclaredSettings', () => {
  it('keeps each kind in its strict form, with tidy one-line text', () => {
    expect(validateDeclaredSettings([{ ...months, label: '  Older \n than ', help: ' ', options: [] }])).toEqual([months]);
    expect(validateDeclaredSettings([{ ...totals, min: 1, unit: 'x', help: 'At the end.' }])).toEqual([{ ...totals, help: 'At the end.' }]);
    expect(RATE).toEqual({ ...rate, integer: false });
    expect(validateDeclaredSettings([])).toEqual([]);
  });
  it('allows eight settings and refuses nine', () => {
    const many = (count: number) => Array.from({ length: count }, (_, index) => ({ ...totals, name: `s${index}` }));
    expect(validateDeclaredSettings(many(8))).toHaveLength(8);
    expect(() => validateDeclaredSettings(many(9))).toThrow('at most 8');
  });
  it.each<[string, SettingArgs, string]>([
    ['a badly formed name', { ...months, name: 'Months!' }, 'needs a name'],
    ['a prototype name', { ...months, name: '__proto__' }, 'needs a name'],
    ['a blank label', { ...months, label: '  ' }, 'a label'],
    ['a missing range', { name: 'n', label: 'N', kind: 'number', default: 1 }, 'min and max'],
    ['min equal to max', { ...months, min: 6, max: 6 }, 'min must be below'],
    ['min above max', { ...months, min: 7, max: 6 }, 'min must be below'],
    ['a fractional limit for whole numbers', { ...months, min: 0.5 }, 'whole numbers'],
    ['a default above the range', { ...months, default: 61 }, 'default'],
    ['a fractional default for whole numbers', { ...months, default: 6.5 }, 'default'],
    ['text as a numeric default', { ...months, default: '6' }, 'numeric default'],
    ['NaN', { ...months, default: Number.NaN }, 'numeric default'],
    ['infinity', { ...months, max: Number.POSITIVE_INFINITY }, 'between -1e12 and 1e12'],
    ['one option', { ...region, options: region.options!.slice(0, 1) }, '2 to 20 options'],
    ['no options', { name: 'c', label: 'C', kind: 'choice', default: 'a' }, '2 to 20 options'],
    ['two options with one value', { ...region, options: [region.options![0]!, region.options![0]!] }, 'same value'],
    ['a default that is not an option', { ...region, default: 'geneva' }, 'default'],
    ['yes as text', { ...totals, default: 'yes' }, 'true or false'],
  ])('refuses %s and says which setting', (_name, setting, reason) => {
    expect(() => validateDeclaredSettings([totals, { ...setting, name: setting.name }])).toThrow(expect.objectContaining({ code: 'VALIDATION_ERROR', message: expect.stringMatching(/^Setting 2 /) }));
    expect(() => validateDeclaredSettings([totals, setting])).toThrow(reason);
  });
  it('refuses two settings with one name', () => {
    expect(() => validateDeclaredSettings([months, { ...totals, name: 'months' }])).toThrow('same name');
  });
});

describe('resolveSettingValues', () => {
  it('fills in usual values, and keeps 0, false, and both ends of a range', () => {
    expect(resolveSettingValues(ALL)).toEqual({ months: 6, region: 'zürich', totals: false, rate: 0 });
    expect(resolveSettingValues(ALL, { months: 1, totals: true })).toEqual({ months: 1, region: 'zürich', totals: true, rate: 0 });
    expect(resolveSettingValues([MONTHS], { months: 60 })).toEqual({ months: 60 });
    expect(resolveSettingValues([TOTALS, RATE], { totals: false, rate: 0 })).toEqual({ totals: false, rate: 0 });
    expect(resolveSettingValues([RATE], { rate: 2.25 })).toEqual({ rate: 2.25 });
    expect(resolveSettingValues([])).toEqual({});
  });
  it.each<[string, DeclaredSetting, unknown, string]>([
    ['below the range', MONTHS, 0, 'Older than must be a whole number from 1 to 60.'],
    ['above the range', MONTHS, 61, 'Older than must be a whole number from 1 to 60.'],
    ['a fraction', MONTHS, 6.5, 'Older than must be a whole number from 1 to 60.'],
    ['a number as text', MONTHS, '6', 'Older than must be a whole number from 1 to 60.'],
    ['nothing', MONTHS, undefined, 'Older than must be a whole number from 1 to 60.'],
    ['NaN', RATE, Number.NaN, 'Rate must be a number from -1.5 to 2.5.'],
    ['an unknown option', REGION, 'SECRET-41', 'Region must be one of: Zürich 😀, Every region.'],
    ['a number for yes or no', TOTALS, 1, 'Add a total row must be yes or no.'],
  ])('refuses %s with the label and what is allowed, never the value', (_name, setting, value, message) => {
    expect(settingProblem(setting, value)).toBe(message);
    expect(() => resolveSettingValues([setting], { [setting.name]: value })).toThrow(expect.objectContaining({ code: 'VALIDATION_ERROR', message }));
  });
  it('refuses names the code does not have, without repeating them', () => {
    expect(() => resolveSettingValues([MONTHS], { weeks: 3 })).toThrow(/^This saved task does not have one of the settings you sent\./);
    expect(() => resolveSettingValues([MONTHS], JSON.parse('{"__proto__": 3}') as Record<string, unknown>)).toThrow('does not have one of the settings');
    expect(() => resolveSettingValues([], { months: 3 })).toThrow('This saved task has no settings to change.');
  });
});

describe('stored settings', () => {
  it('reads them back, and nothing for code without any', () => {
    expect(parseDeclaredSettings(null)).toEqual([]);
    expect(parseDeclaredSettings(JSON.stringify(ALL))).toEqual(ALL);
    expect(effectiveSettings(JSON.stringify([MONTHS]), null).values).toEqual({ months: 6 });
    expect(effectiveSettings(JSON.stringify([MONTHS]), '{"months":12}')).toEqual({ declared: [MONTHS], values: { months: 12 } });
    expect(effectiveSettings(null, null)).toEqual({ declared: [], values: {} });
  });
  it.each(['{', '{}', '[1]', JSON.stringify([{ ...months, extra: 1 }]), JSON.stringify([{ ...months, default: 99 }])])('refuses a declaration that is not valid: %s', (stored) => {
    expect(() => parseDeclaredSettings(stored)).toThrow(RevisionIntegrityError);
  });
  it.each(['{', '[]', '{"months":99}', '{"weeks":1}', '{"months":null}'])('refuses stored values that are not valid: %s', (stored) => {
    expect(() => effectiveSettings(JSON.stringify([MONTHS]), stored)).toThrow(RevisionIntegrityError);
  });
});

describe('settings as a person reads them', () => {
  it('formats each kind', () => {
    expect(ALL.map((setting) => formatSettingValue(setting, setting.default))).toEqual(['6 months', 'Zürich 😀', 'No', '0']);
    expect(formatSettingValue(TOTALS, true)).toBe('Yes');
    expect(formatSettingValue({ ...RATE, max: 1e12 } as DeclaredSetting, 1234567.25)).toBe('1,234,567.25');
    expect(ALL.map(describeSettingRange)).toEqual(['1 to 60', 'Zürich 😀, Every region', 'Yes or No', '-1.5 to 2.5']);
  });
  it('shows the usual value beside the one used, and marks a change', () => {
    expect(describeRunSettings([MONTHS, TOTALS], { months: 12, totals: false })).toEqual([
      { label: 'Older than', value: '12 months', usual: '6 months', changed: true },
      { label: 'Add a total row', value: 'No', usual: 'No', changed: false },
    ]);
  });
});

describe('settingsEnvironment', () => {
  it('adds no entry without settings, and one plain-ASCII JSON object with them', () => {
    expect(settingsEnvironment({})).toEqual({});
    expect(settingsEnvironment({ months: 6 })).toEqual({ AUTOMATE_SETTINGS: '{"months":6}' });
    const values = { region: 'Zürich 😀 \u007f "q"', totals: false, rate: 0 };
    const text = settingsEnvironment(values).AUTOMATE_SETTINGS!;
    expect(text).toMatch(/^[\x20-\x7e]+$/);
    expect(JSON.parse(text)).toEqual(values);
  });
});
