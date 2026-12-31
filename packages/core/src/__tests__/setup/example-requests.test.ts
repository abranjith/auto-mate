import { describe, expect, it } from 'vitest';
import type { ColumnProfile } from '../../contracts/upload-api';
import { MAX_EXAMPLE_REQUESTS, suggestRequests } from '../../setup/example-requests';
import { SAMPLES, findSample } from '../../setup/samples';
import { column, table } from '../ingestion/profile-fixtures';

const amount = (name = 'amount', overrides: Partial<ColumnProfile> = {}) => column({ name, inferredType: 'decimal', valueCount: 60, distinctCount: 38, ...overrides });
const group = (name = 'category', distinctCount: number | null = 4) => column({ name, inferredType: 'string', valueCount: 60, distinctCount });
const date = (name = 'sale_date', overrides: Partial<ColumnProfile> = {}) => column({ name, inferredType: 'date', valueCount: 60, distinctCount: 60, ...overrides });
const file = (...columns: ColumnProfile[]) => [table({ columns, columnCount: columns.length })];
const ids = (...files: Parameters<typeof suggestRequests>[0]) => suggestRequests(files).map(({ id }) => id);

describe('suggestRequests', () => {
  it('offers a total, a monthly chart, and a clean-up, with the clean-up last', () => {
    const examples = suggestRequests([file(date(), group(), amount())]);
    expect(examples.map(({ id }) => id)).toEqual(['monthly', 'totals', 'clean-up']);
    expect(examples[1]?.request).toContain('"amount" for each "category"');
    expect(examples).toHaveLength(MAX_EXAMPLE_REQUESTS);
  });
  it('offers the rows with a blank date first', () => {
    expect(suggestRequests([file(group(), date('repaired_on', { blankCount: 7 }))])[0]).toMatchObject({ id: 'missing-dates', request: expect.stringContaining('"repaired_on" is blank') });
    expect(ids(file(group(), date('repaired_on', { nullCount: 1 })))).toEqual(['missing-dates', 'clean-up']);
    expect(ids(file(group(), date()))).toEqual(['clean-up']);
  });
  it('offers to combine files with the same columns in any order', () => {
    expect(ids(file(group(), amount()), file(amount(), group()))).toEqual(['combine', 'totals', 'clean-up']);
    expect(ids(file(group(), amount()), file(group('area'), amount()))).toEqual(['totals', 'clean-up']);
    expect(ids(file(group(), amount()), [])).toEqual(['totals', 'clean-up']);
  });
  it.each([[1, false], [2, true], [50, true], [51, false], [null, false]] as const)('groups by a text column with %s different values: %s', (distinct, offered) => {
    expect(ids(file(group('area', distinct), amount())).includes('totals')).toBe(offered);
  });
  it.each([
    ['every value differs', amount('amount', { distinctCount: 60 })],
    ['the name ends in id', amount('customer_id')],
    ['the name is ID', amount('ID')],
    ['the name ends in Id', amount('orderId')],
    ['it is a map coordinate', amount('latitude')],
    ['it is a whole number with too many values to count', amount('code', { inferredType: 'integer', distinctCount: null })],
  ])('does not add up a number column when %s', (_why, number) => {
    expect(ids(file(group(), number))).toEqual(['clean-up']);
  });
  it('still adds up amounts whose name only contains the letters id, and very varied decimals', () => {
    expect(ids(file(group(), amount('paid')))).toContain('totals');
    expect(ids(file(group(), amount('amount', { distinctCount: null })))).toContain('totals');
  });
  it('offers nothing when no column has a usable name', () => {
    expect(ids(file(group('column_1'), amount('column_2')))).toEqual([]);
    expect(ids(file(group('  '), amount('x'.repeat(61))))).toEqual([]);
  });
  it('accepts a name of exactly 60 characters', () => {
    expect(ids(file(group('x'.repeat(60)), amount()))).toContain('totals');
  });
  it('keeps markup and formulas as plain text and removes line breaks, quotes, and hidden characters', () => {
    const [totals] = suggestRequests([file(group('<b>x</b>\r\n"area"\u202e'), amount('=SUM(A1)'))]);
    expect(totals?.request).toContain('"=SUM(A1)" for each "<b>x</b> \'area\'"');
    // eslint-disable-next-line no-control-regex -- asserting that none are left
    expect(totals?.request).not.toMatch(/[\u0000-\u001f\u202e]/);
  });
  it('uses the first visible sheet with rows', () => {
    const sheets = [table({ rowCount: 0, columns: [amount('empty')] }), table({ isHidden: true, columns: [amount('hidden')] }), table({ columns: [group(), amount('shown')] })];
    expect(suggestRequests([sheets])[0]?.request).toContain('"shown"');
  });
  it.each([[[]], [[[]]], [[[], []]]])('returns nothing, without failing, when no profile exists', (files) => {
    expect(suggestRequests(files)).toEqual([]);
  });
});

describe('samples', () => {
  it('finds a sample by id and ignores an unknown or missing one', () => {
    expect(findSample('potholes')?.rowCount).toBe(40);
    expect(findSample('nope')).toBeUndefined();
    expect(findSample(undefined)).toBeUndefined();
  });
  it('gives each sample its own id and file', () => {
    expect(new Set(SAMPLES.map(({ id }) => id)).size).toBe(SAMPLES.length);
    expect(new Set(SAMPLES.map(({ filename }) => filename)).size).toBe(SAMPLES.length);
  });
});
