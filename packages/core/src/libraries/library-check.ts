// ---------------------------------------------------------------------------
// The four checks on a library the AI asks for (FEAT-123): known problems,
// where it came from, how new it is, and whether it installs without running
// code. These are the decisions and their wording. The server does the lookups.
//
// They are due diligence, not proof: nobody reads the library's own code, and
// once added it can do what the person can do. No sentence here may say more.
//
// Library details come from PyPI and OSV, so they are untrusted text. Only the
// short, checked values below are kept; free text from a service never is.
// ---------------------------------------------------------------------------

import { Type, type Static } from '@sinclair/typebox';
import { isPopularLibrary } from './popular-libraries';

/** A version must have been out this long, so that others can find a bad one first. */
export const LIBRARY_MIN_AGE_DAYS = 7;
/** A library first released less than this long ago gets a note. */
export const LIBRARY_NEW_DAYS = 90;
/** Names the AI can ask for at once. */
export const MAX_LIBRARIES_PER_REQUEST = 5;
const DAY_MS = 86_400_000;
const NAME = /^[a-z0-9](?:[a-z0-9-]{0,98}[a-z0-9])?$/;

/**
 * Write a library name the way PyPI compares them: capitals, `_`, and `.` make no difference.
 * @param name A name as someone typed it.
 * @returns The normalized name, or null when it cannot be a library name.
 * @example normalizeLibraryName('Scikit_Learn') // 'scikit-learn'
 */
export function normalizeLibraryName(name: string): string | null {
  const normalized = name.trim().toLowerCase().replace(/[-_.]+/g, '-');
  return NAME.test(normalized) ? normalized : null;
}

export const PROBLEM_SEVERITIES = ['unknown', 'low', 'moderate', 'high', 'critical'] as const;
export type ProblemSeverity = (typeof PROBLEM_SEVERITIES)[number];
const Nullable = (schema: ReturnType<typeof Type.String>) => Type.Union([schema, Type.Null()]);

/** One published report about a version. */
export const LibraryProblemSchema = Type.Object({
  id: Type.String({ maxLength: 60 }),
  severity: Type.Union(PROBLEM_SEVERITIES.map((severity) => Type.Literal(severity))),
  malicious: Type.Boolean(),
  /** Whether a later version fixes it. */
  fixed: Type.Boolean(),
});
export type LibraryProblem = Static<typeof LibraryProblemSchema>;

/** What the checks found about one added library. Dates are ISO 8601. */
export const LibraryRecordSchema = Type.Object({
  name: Type.String({ maxLength: 100 }),
  version: Type.String({ maxLength: 60 }),
  /** False for a library that only comes along with a requested one. */
  requested: Type.Boolean(),
  releasedAt: Nullable(Type.String({ maxLength: 40 })),
  /** Where PyPI recorded that it was built, such as `github.com/owner/name`. Requested libraries only. */
  origin: Nullable(Type.String({ maxLength: 200 })),
  firstReleasedAt: Nullable(Type.String({ maxLength: 40 })),
  problems: Type.Array(LibraryProblemSchema),
});
export type LibraryRecord = Static<typeof LibraryRecordSchema>;
export const LibraryRecordsSchema = Type.Array(LibraryRecordSchema);

export const LIBRARY_REFUSALS = ['bad_name', 'unknown', 'malicious', 'too_new', 'not_ready_built', 'startup_code', 'conflict'] as const;
export type LibraryRefusal = (typeof LIBRARY_REFUSALS)[number];

/**
 * Say why a library was not added, in the application's own words.
 * @param refusal Which check stopped it.
 * @param library The library the problem is in.
 * @returns One or two sentences with no text from a service.
 * @example describeLibraryRefusal('unknown', 'panddas')
 */
export function describeLibraryRefusal(refusal: LibraryRefusal, library: string): string {
  switch (refusal) {
    case 'bad_name': return 'That is not a library name. Use the exact name from PyPI.';
    case 'unknown': return `PyPI has no library called ${library}. Check the spelling.`;
    case 'malicious': return `${library} has been reported as malicious, so Auto-Mate won't add it.`;
    case 'too_new': return `Every version of ${library} that fits came out less than ${LIBRARY_MIN_AGE_DAYS} days ago. Auto-Mate waits that long, so that others can find a bad release first.`;
    case 'not_ready_built': return `${library} has no ready-built version for this computer. Adding it would run its setup code, so Auto-Mate won't.`;
    case 'startup_code': return `${library} adds code that runs every time Python starts, so Auto-Mate won't add it.`;
    case 'conflict': return `${library} doesn't fit with the libraries Auto-Mate already has, or something it needs can't be added here.`;
  }
}

/**
 * The first malicious report among checked libraries.
 * @param records Everything that would be added.
 * @returns The name of the reported library, or null.
 * @example findMalicious(records)
 */
export function findMalicious(records: readonly Pick<LibraryRecord, 'name' | 'problems'>[]): string | null {
  return records.find(({ problems }) => problems.some(({ malicious }) => malicious))?.name ?? null;
}

export const LIBRARY_CHECKS = ['known_problems', 'origin', 'age', 'safe_to_install'] as const;
/** One line for one check. A `note` is worth reading; it never stops anything. */
export interface LibraryCheckLine { readonly check: (typeof LIBRARY_CHECKS)[number]; readonly tone: 'ok' | 'note'; readonly text: string }

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const daysSince = (iso: string, now: Date) => Math.max(0, Math.floor((now.getTime() - Date.parse(iso)) / DAY_MS));
const worst = (problems: readonly LibraryProblem[]) => problems.reduce<ProblemSeverity>((most, { severity }) => PROBLEM_SEVERITIES.indexOf(severity) > PROBLEM_SEVERITIES.indexOf(most) ? severity : most, 'unknown');

/**
 * Sum up the known problems of one or more libraries.
 * @param problems Reports that are not malicious.
 * @returns A sentence, or null when there are none.
 * @example describeProblems([{ id: 'GHSA-1', severity: 'high', malicious: false, fixed: true }])
 */
export function describeProblems(problems: readonly LibraryProblem[]): string | null {
  if (problems.length === 0) return null;
  const severity = worst(problems);
  const rated = severity === 'unknown' ? '' : problems.length === 1 ? `, rated ${severity}` : `, the worst rated ${severity}`;
  const fixes = problems.filter(({ fixed }) => fixed).length;
  const fix = fixes === 0 ? 'No fix is out yet.' : fixes === problems.length ? 'A later version fixes this.' : 'A later version fixes some of them.';
  return `${plural(problems.length, 'known security problem')}${rated}. ${fix}`;
}

/** What is known about problems in the library and everything it brings. */
function problemLine(record: LibraryRecord, companions: readonly LibraryRecord[]): LibraryCheckLine {
  const text = describeProblems([record, ...companions].flatMap(({ problems }) => problems));
  return { check: 'known_problems', tone: text ? 'note' : 'ok', text: text ?? 'No known security problems.' };
}

/** Where it was built and how long it has existed. */
function originLine(record: LibraryRecord, now: Date): LibraryCheckLine {
  const age = record.firstReleasedAt === null ? null : daysSince(record.firstReleasedAt, now);
  const isNew = age !== null && age < LIBRARY_NEW_DAYS;
  const built = record.origin ? `Built from ${record.origin}.` : 'PyPI has no record of where it was built.';
  const first = age === null ? '' : isNew ? ` First released only ${plural(age, 'day')} ago.` : ` First released in ${new Date(Date.parse(record.firstReleasedAt!)).getUTCFullYear()}.`;
  return { check: 'origin', tone: record.origin && !isNew ? 'ok' : 'note', text: `${built}${first}` };
}

/**
 * Describe the four checks for one requested library.
 * @param record The requested library.
 * @param companions The libraries that come with it.
 * @param now The current time, for ages.
 * @returns Four lines, always in the same order.
 * @example describeLibraryChecks(record, [], new Date())
 */
export function describeLibraryChecks(record: LibraryRecord, companions: readonly LibraryRecord[], now: Date): LibraryCheckLine[] {
  const age: LibraryCheckLine = record.releasedAt === null
    ? { check: 'age', tone: 'note', text: 'PyPI does not say when this version came out.' }
    : { check: 'age', tone: 'ok', text: `Version ${record.version} has been out for ${plural(daysSince(record.releasedAt, now), 'day')}.` };
  return [problemLine(record, companions), originLine(record, now), age, { check: 'safe_to_install', tone: 'ok', text: 'It can be added without running its setup code.' }];
}

/** `github.com/owner` of an origin. A project can move its builds to another repository of the same owner. */
const ownerOf = (origin: string) => origin.split('/').slice(0, 2).join('/');

/** A library the person agreed to earlier. */
export interface AllowedLibrary { readonly name: string; readonly origin: string | null }

/**
 * Whether the person has to be asked about a library.
 * @param record The requested library as checked now.
 * @param allowed What they agreed to before, if anything.
 * @returns False for a popular library, or an allowed one that still comes from the same owner.
 * @example needsLibraryQuestion(record, undefined)
 */
export function needsLibraryQuestion(record: Pick<LibraryRecord, 'name' | 'origin'>, allowed: AllowedLibrary | undefined): boolean {
  if (isPopularLibrary(record.name)) return false;
  if (!allowed) return true;
  // Gaining a record where there was none is an improvement. Losing or changing one is not.
  return allowed.origin !== null && (record.origin === null || ownerOf(allowed.origin) !== ownerOf(record.origin));
}
