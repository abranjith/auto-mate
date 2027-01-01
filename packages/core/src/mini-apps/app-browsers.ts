// Which browsers may keep an app's data (FEAT-125).
//
// An app that can send data out must not be given any. A browser is listed only
// after `pnpm test:browser` passes in it, with the tested version as its
// minimum. Everything else is off: Firefox, Safari, other Chromium brands, older
// versions, and pages where the browser does not say what it is.

/** One entry of `navigator.userAgentData.brands`. */
export interface BrowserBrand { readonly brand: string; readonly version: string }

/** Browsers proven to keep an app from sending data out, by brand and first tested version. */
export const APP_DATA_BROWSERS: readonly { readonly brand: string; readonly minVersion: number }[] = Object.freeze([
  { brand: 'Google Chrome', minVersion: 159 },
  { brand: 'Microsoft Edge', minVersion: 159 },
]);

/**
 * Whether this browser may load and save an app's data.
 *
 * @param brands `navigator.userAgentData?.brands`; undefined where the browser has none.
 * @returns True only for a listed brand at or above its tested version.
 * @example canKeepAppData([{ brand: 'Google Chrome', version: '159' }]) // true
 */
export function canKeepAppData(brands: readonly BrowserBrand[] | undefined): boolean {
  return (brands ?? []).some(({ brand, version }) => /^\d+$/.test(version) && APP_DATA_BROWSERS.some((known) => known.brand === brand && Number(version) >= known.minVersion));
}
