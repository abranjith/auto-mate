import { resolveSettingValues, settingProblem, type DeclaredSetting, type SettingValues } from '@automate/core';

/** What the person entered, by setting name. A setting they did not touch is absent and uses its usual value. */
export type SettingsDraft = Readonly<Record<string, string | boolean>>;
export interface SettingsReading { readonly values: SettingValues | null; readonly problems: Readonly<Record<string, string>> }

/** A decimal comma needs one or two digits after it, so "1,500" is refused and never read as one and a half. */
const AMOUNT = /^-?(?:\d+|\d*\.\d+|\d*,\d{1,2})$/;

/** What one field holds, as the value it stands for. An empty or unreadable number is undefined, never zero. */
function entered(setting: DeclaredSetting, draft: SettingsDraft): unknown {
  const typed = Object.hasOwn(draft, setting.name) ? draft[setting.name] : undefined;
  if (typed === undefined) return setting.default;
  if (setting.kind !== 'number' || typeof typed !== 'string') return typed;
  return AMOUNT.test(typed.trim()) ? Number(typed.trim().replace(',', '.')) : undefined;
}

/** The value for a field to show. */
export function shown(setting: DeclaredSetting, draft: SettingsDraft): string | boolean {
  const typed = Object.hasOwn(draft, setting.name) ? draft[setting.name] : undefined;
  return typed ?? (typeof setting.default === 'number' ? String(setting.default) : setting.default);
}

/** Whether a field stands for something other than the usual value. */
export const isChanged = (setting: DeclaredSetting, draft: SettingsDraft): boolean => entered(setting, draft) !== setting.default;

/** Read every field: the values to send, or what is wrong beside each one. */
export function readDraft(settings: readonly DeclaredSetting[], draft: SettingsDraft): SettingsReading {
  const problems = Object.fromEntries(settings.flatMap((setting) => { const problem = settingProblem(setting, entered(setting, draft)); return problem ? [[setting.name, problem]] : []; }));
  if (Object.keys(problems).length) return { values: null, problems };
  return { values: resolveSettingValues(settings, Object.fromEntries(settings.map((setting) => [setting.name, entered(setting, draft)]))), problems };
}

/** Carry entries over to a newer revision. One it lacks, or no longer allows, goes back to the usual value, and `reset` says so. */
export function carryOver(settings: readonly DeclaredSetting[], draft: SettingsDraft): { readonly draft: SettingsDraft; readonly reset: boolean } {
  const kept = Object.entries(draft).filter(([name]) => { const setting = settings.find((item) => item.name === name); return setting && settingProblem(setting, entered(setting, draft)) === null; });
  return { draft: Object.fromEntries(kept), reset: kept.length < Object.keys(draft).length };
}
