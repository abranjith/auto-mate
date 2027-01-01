import { describe, expect, it } from 'vitest';
import { APP_DATA_BROWSERS, canKeepAppData } from '../../index';

const chrome = (version: string) => [{ brand: 'Not/A)Brand', version: '8' }, { brand: 'Chromium', version }, { brand: 'Google Chrome', version }];

describe('canKeepAppData', () => {
  it.each(APP_DATA_BROWSERS)('allows $brand from its tested version', ({ brand, minVersion }) => {
    expect(canKeepAppData([{ brand, version: String(minVersion) }])).toBe(true);
    expect(canKeepAppData([{ brand, version: String(minVersion + 20) }])).toBe(true);
    expect(canKeepAppData([{ brand, version: String(minVersion - 1) }])).toBe(false);
  });

  it('finds the brand among the others a browser names', () => expect(canKeepAppData(chrome('159'))).toBe(true));

  it.each([
    ['a browser that does not say what it is', undefined],
    ['an empty list', []],
    ['Chromium alone', [{ brand: 'Chromium', version: '200' }]],
    ['a brand that was not tested', [{ brand: 'Chromium', version: '200' }, { brand: 'Opera', version: '200' }]],
    ['a version that is not a number', [{ brand: 'Google Chrome', version: '159.0' }]],
    ['an empty version', [{ brand: 'Google Chrome', version: '' }]],
    ['a brand in other letters', [{ brand: 'google chrome', version: '200' }]],
  ])('refuses %s', (_, brands) => expect(canKeepAppData(brands)).toBe(false));
});
