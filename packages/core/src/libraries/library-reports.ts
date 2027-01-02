// ---------------------------------------------------------------------------
// Problems reported after a library was added (FEAT-123). Auto-Mate looks the
// libraries of saved tasks up once a day. A malicious report holds the task.
// Anything else is a note, because most such problems do not touch what one
// script does, and stopping for each would teach people to ignore them.
// ---------------------------------------------------------------------------

import { Type, type Static } from '@sinclair/typebox';
import { LibraryProblemSchema, describeProblems, findMalicious, type LibraryRecord } from './library-check';

/** What the last lookup said, for the libraries that have any report at all. */
export const LibraryReportsSchema = Type.Array(Type.Object({ name: Type.String({ maxLength: 100 }), problems: Type.Array(LibraryProblemSchema) }));
export type LibraryReports = Static<typeof LibraryReportsSchema>;

/** What a saved task's page says about its added libraries. */
export const LibraryNoticeSchema = Type.Object({
  /** The library that holds the task, or null. */
  reported: Type.Union([Type.String(), Type.Null()]),
  /** One sentence for each library with a problem that was not known when it was added. */
  notes: Type.Array(Type.String()),
  /** When the lookup was made. An older answer stays until a newer one arrives. */
  checkedAt: Type.String(),
});
export type LibraryNotice = Static<typeof LibraryNoticeSchema>;

/**
 * Say why a saved task does not start.
 * @param library The library reported as malicious.
 * @returns Two sentences; the page adds **Repair with AI**.
 * @example describeReportedLibrary('acme-lib')
 */
export function describeReportedLibrary(library: string): string {
  return `A library this task uses, ${library}, has been reported as malicious. Auto-Mate won't run it.`;
}

/**
 * Compare the last lookup with what was known when the libraries were added.
 * @param records What the checks found then.
 * @param reports What the lookup found.
 * @param checkedAt When the lookup was made, in ISO 8601.
 * @returns What to show, or null when there is nothing new.
 * @example libraryNotice(set.records, reports, '2027-01-01T12:00:00.000Z')
 */
export function libraryNotice(records: readonly LibraryRecord[], reports: LibraryReports, checkedAt: string): LibraryNotice | null {
  const reported = findMalicious(reports);
  const notes = reports.flatMap(({ name, problems }) => {
    const record = records.find((known) => known.name === name);
    const added = problems.filter(({ id, malicious }) => !malicious && !record?.problems.some((known) => known.id === id));
    const text = describeProblems(added);
    return record && text ? [`${name} ${record.version}, a library this task uses, now has ${text}`] : [];
  });
  return reported || notes.length ? { reported, notes, checkedAt } : null;
}
