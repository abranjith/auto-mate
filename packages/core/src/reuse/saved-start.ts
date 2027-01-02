// ---------------------------------------------------------------------------
// Whether a saved task can start without being checked again (FEAT-123).
//
// Code a person approved does not change by itself. While the code, Python,
// the packages, and Auto-Mate's rules are the same, checking it again tells
// them nothing new, so **Start** is enough.
// ---------------------------------------------------------------------------

import { Type, type Static } from '@sinclair/typebox';
import { AddedLibrariesSchema } from '../libraries/library-requests';
import { ShownAccessSchema } from '../verification/access';

/** Why a saved task is checked before it runs. */
export const CHECK_FIRST_REASONS = ['runtime_changed', 'rules_changed', 'runtime_unknown', 'not_approved'] as const;
export type CheckFirstReason = (typeof CHECK_FIRST_REASONS)[number];

/** What **Start** will do for one saved task. */
export const SavedStartSchema = Type.Object({
  ready: Type.Boolean(),
  /** When the person approved this exact code. Null when they have not, or not with this Python and these rules. */
  approvedAt: Type.Union([Type.String(), Type.Null()]),
  /** Null when it is ready. */
  reason: Type.Union([...CHECK_FIRST_REASONS.map((reason) => Type.Literal(reason)), Type.Null()]),
  /** What the code uses, as it was last approved. Null when that is not recorded. */
  access: Type.Union([Type.Array(ShownAccessSchema), Type.Null()]),
  /** Left out for a task that needs only the included libraries. */
  libraries: Type.Optional(AddedLibrariesSchema),
}, { additionalProperties: false });
export type SavedStart = Static<typeof SavedStartSchema>;

const WHY: Readonly<Record<CheckFirstReason, string>> = {
  runtime_changed: 'Python or a library changed',
  rules_changed: "Auto-Mate's checks changed",
  runtime_unknown: 'Python is not ready yet',
  not_approved: 'Auto-Mate has no approval of this exact code',
};

/**
 * Write a moment as a date in words, in the reader's own time zone.
 *
 * @param iso An ISO date and time.
 * @returns For example "1 January 2027".
 * @example formatDay('2027-01-01T12:00:00.000Z') // '1 January 2027'
 */
export function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

/**
 * Say what happens after **Start**.
 *
 * @param start Whether the task is ready, and why not.
 * @returns Sentences shown above the button.
 * @example describeSavedStart({ ready: false, approvedAt: null, reason: 'runtime_changed', access: null })
 */
export function describeSavedStart(start: SavedStart): string {
  if (start.ready && start.approvedAt !== null) return `You approved this code on ${formatDay(start.approvedAt)} and it hasn't changed. It runs as soon as you start it. Nothing is sent to the AI.`;
  return `This will be checked first, because ${WHY[start.reason ?? 'not_approved']}. Then it waits for your go-ahead. Nothing is sent to the AI.`;
}

/**
 * Say why a run has no check results.
 *
 * @param approvedAt When the person approved the code.
 * @returns Two sentences for the run's record.
 * @example describeEarlierApproval('2027-01-01T12:00:00.000Z')
 */
export function describeEarlierApproval(approvedAt: string): string {
  return `Not checked again. You approved this exact code on ${formatDay(approvedAt)}.`;
}
