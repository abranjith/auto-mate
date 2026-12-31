// How the Results page narrows its list (FEAT-120): everyday type groups, and
// calendar dates turned into instants. Browser-safe: no Node built-ins.

import type { ArtifactType } from '../contracts/generation-api';
import { ValidationError } from '../errors/index';
import { localMidnightUtc } from '../reuse/as-of';

/** One entry of the type filter: what it is called, and the output types it covers. */
export interface ResultTypeGroupPolicy {
  readonly label: string;
  readonly types: readonly ArtifactType[];
}

/** The type filters a person can choose, in the order they are shown. Every output type is in exactly one. */
export const RESULT_TYPE_GROUPS = Object.freeze({
  tables: { label: 'Tables', types: ['csv', 'xlsx'] },
  reports: { label: 'Reports and charts', types: ['html', 'plotly-html', 'pdf', 'markdown'] },
  pictures: { label: 'Pictures', types: ['image'] },
  text: { label: 'Text and data', types: ['text', 'json'] },
} as const satisfies Record<string, ResultTypeGroupPolicy>);

export type ResultTypeGroup = keyof typeof RESULT_TYPE_GROUPS;
export const RESULT_TYPE_GROUP_KEYS = Object.freeze(Object.keys(RESULT_TYPE_GROUPS) as ResultTypeGroup[]);

/**
 * Whether a text names one of the type filters.
 *
 * @param value Any value, for example one from the page address.
 * @returns True for a key of `RESULT_TYPE_GROUPS`.
 * @example isResultTypeGroup('tables') // true
 */
export function isResultTypeGroup(value: unknown): value is ResultTypeGroup {
  return typeof value === 'string' && (RESULT_TYPE_GROUP_KEYS as readonly string[]).includes(value);
}

/**
 * Whether a text is a date that exists, written `YYYY-MM-DD`.
 *
 * @param text The text to check.
 * @returns False for another format, and for a day such as 30 February.
 * @example isCalendarDate('2026-02-30') // false
 */
export function isCalendarDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const instant = new Date(`${text}T00:00:00.000Z`);
  return !Number.isNaN(instant.getTime()) && instant.toISOString().slice(0, 10) === text;
}

/** The day after a calendar date. The year may take five digits, which `localMidnightUtc` accepts. */
function nextDay(date: string): string {
  const next = new Date(`${date}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return `${next.getUTCFullYear()}-${next.getUTCMonth() + 1}-${next.getUTCDate()}`;
}

/** The first second of a day in a zone. Nothing was made before 1970, so earlier days count as its start. */
const startOfDay = (date: string, timeZone: string): number => Math.max(0, Math.floor(localMidnightUtc(date, timeZone) / 1000));

/**
 * Turn the first and last day a person chose into instants, in their own time zone.
 *
 * @param options The optional first and last day, both included, and the IANA time zone they are in.
 * @returns `from`, the first second included, and `before`, the first second left out, in seconds since 1970.
 * @throws ValidationError for a date that does not exist, or a last day before the first.
 * @example resultDateBounds({ from: '2026-12-01', to: '2026-12-01', timeZone: 'UTC' }) // { from: 1796083200, before: 1796169600 }
 */
export function resultDateBounds({ from, to, timeZone }: { readonly from?: string | undefined; readonly to?: string | undefined; readonly timeZone: string }): { from?: number; before?: number } {
  for (const date of [from, to]) if (date !== undefined && !isCalendarDate(date)) throw new ValidationError('Choose a real date.');
  if (from !== undefined && to !== undefined && to < from) throw new ValidationError('Choose an end date on or after the start date.');
  return {
    ...(from === undefined ? {} : { from: startOfDay(from, timeZone) }),
    ...(to === undefined ? {} : { before: startOfDay(nextDay(to), timeZone) }),
  };
}
