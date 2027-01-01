import { MANUAL_MINUTES_MAX } from './limits';

export type ManualTimeUnit = 'minutes' | 'hours';
/** An answer in whole minutes, null when it was left blank, or what is wrong with it. */
export type ManualTimeResult = { readonly ok: true; readonly minutes: number | null } | { readonly ok: false; readonly problem: string };

const PROBLEM = `Enter a number such as 45 or 1.5, for a time from 1 minute to ${MANUAL_MINUTES_MAX / 60} hours.`;
/** At most two decimals, so that "1,500" is refused and never read as one and a half. */
const AMOUNT = /^(?:\d+|\d*[.,]\d{1,2})$/;

/**
 * Read the answer to "How long would this take by hand?".
 * @param text What the person typed. A decimal point or a decimal comma is fine.
 * @param unit The unit they chose.
 * @returns Whole minutes, null for a blank answer, or one plain sentence on what to enter.
 * @example toManualMinutes('1,5', 'hours') // { ok: true, minutes: 90 }
 */
export function toManualMinutes(text: string, unit: ManualTimeUnit): ManualTimeResult {
  const typed = text.trim();
  if (typed === '') return { ok: true, minutes: null };
  if (!AMOUNT.test(typed)) return { ok: false, problem: PROBLEM };
  const minutes = Math.round(Number(typed.replace(',', '.')) * (unit === 'hours' ? 60 : 1));
  return isManualMinutes(minutes) ? { ok: true, minutes } : { ok: false, problem: PROBLEM };
}

/**
 * Turn a stored by-hand time back into what a person would type.
 * @param minutes Whole minutes, or null when there is no answer.
 * @returns The amount and unit. Hours are used only for an exact quarter of an hour, so reading it back gives the same time.
 * @example manualTimeInput(150) // { text: '2.5', unit: 'hours' }
 */
export function manualTimeInput(minutes: number | null): { readonly text: string; readonly unit: ManualTimeUnit } {
  if (minutes === null) return { text: '', unit: 'minutes' };
  return minutes >= 60 && minutes % 15 === 0 ? { text: String(minutes / 60), unit: 'hours' } : { text: String(minutes), unit: 'minutes' };
}

/**
 * Whether a number can be stored as a by-hand time.
 * @param minutes The number to check.
 * @returns True for a whole number from 1 to {@link MANUAL_MINUTES_MAX}.
 * @example isManualMinutes(90) // true
 */
export function isManualMinutes(minutes: number): boolean {
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= MANUAL_MINUTES_MAX;
}

/**
 * Say an amount of time in words.
 * @param minutes Whole minutes.
 * @returns Hours and minutes, without a part that is zero.
 * @example describeManualTime(150) // '2 hours 30 minutes'
 */
export function describeManualTime(minutes: number): string {
  const part = (count: number, unit: string): string[] => (count === 0 ? [] : [`${count} ${unit}${count === 1 ? '' : 's'}`]);
  return [...part(Math.floor(minutes / 60), 'hour'), ...part(minutes % 60, 'minute')].join(' ') || '0 minutes';
}
