// Where an app's data comes from and goes to. The page chooses one before the
// frame exists, so no message from an app can reach another app's data.

import { AutoMateError, ERROR_CODES, canKeepAppData, type AppSaveResult, type BrowserBrand } from '@automate/core';
import { getAppData, saveAppData } from '../../api/mini-app-queries';

export interface AppDataStore {
  /** The value to start from, or null. Rejects when it could not be read. */
  load(): Promise<unknown>;
  save(value: unknown): Promise<AppSaveResult>;
}

/** Whether this browser was tested to keep an app from sending its data out. */
export function savingAllowed(from: Navigator = navigator): boolean {
  return canKeepAppData((from as Navigator & { readonly userAgentData?: { readonly brands?: readonly BrowserBrand[] } }).userAgentData?.brands);
}

/** For a browser that may not keep data: nothing is asked for, and nothing is saved. */
export const NO_DATA: AppDataStore = { load: async () => null, save: async () => ({ ok: false, reason: 'unavailable' }) };

/**
 * For a trial: it starts from a copy and keeps changes only while the page is open.
 * @param copy Reads what the app saved. Left out for a new app.
 */
export function trialStore(copy: () => Promise<unknown> = async () => null): AppDataStore {
  let current: Promise<unknown> | undefined;
  return { load: () => (current ??= copy()), save: async (value) => { current = Promise.resolve(value); return { ok: true }; } };
}

/** What went wrong with a save, for the app and the person. */
function refusalOf(cause: unknown): AppSaveResult {
  const code = cause instanceof AutoMateError ? cause.code : null;
  if (code === ERROR_CODES.MINI_APP_DATA_CONFLICT) return { ok: false, reason: 'conflict' };
  return { ok: false, reason: code === ERROR_CODES.MINI_APP_DATA_TOO_LARGE ? 'too_large' : 'failed' };
}

/**
 * For an open app: what it saved is read once, and every save says which save it follows.
 *
 * Without that first read nothing is saved, so a failed read can never lead to
 * an empty value over real data. After a conflict nothing more is saved.
 *
 * @param appId The app in the page's address.
 * @example const store = savedStore(3);
 */
export function savedStore(appId: number): AppDataStore {
  let first: Promise<void> | undefined;
  let value: unknown = null;
  let revision = 0;
  let conflict: AppSaveResult | undefined;
  const read = (): Promise<void> => (first ??= getAppData(appId).then((data) => { value = data.value; revision = data.revision; }));
  return {
    load: async () => { await read(); return value; },
    save: async (next) => {
      if (conflict) return conflict;
      try {
        await read();
        revision = (await saveAppData(appId, next, revision)).revision;
        value = next;
        return { ok: true };
      } catch (cause) {
        const refusal = refusalOf(cause);
        if (!refusal.ok && refusal.reason === 'conflict') conflict = refusal;
        return refusal;
      }
    },
  };
}
