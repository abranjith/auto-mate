// ---------------------------------------------------------------------------
// How a request for a library is put to the person, shown at approval, and
// recorded in a run's steps (FEAT-123). Wording lives here so that the app
// says the same thing everywhere.
// ---------------------------------------------------------------------------

import { Type, type Static } from '@sinclair/typebox';
import type { LibraryRecord } from './library-check';

/** The two answers to a library question, as stored. */
export const ADD_LIBRARY = 'add';
export const SKIP_LIBRARY = 'skip';
/** The longest reason the AI can give for needing a library. */
export const MAX_LIBRARY_REASON_CHARS = 300;

/** Said wherever a person allows libraries: with the question, and in Settings. */
export const LIBRARY_LOOKUP_NOTE = 'To check a library, Auto-Mate looks its name up at PyPI, where libraries come from, and OSV, a list of known problems. Nothing else is sent.';
/** What agreeing to a library means. */
export const LIBRARY_POWER_NOTE = 'Once added, it can use your files and the internet just as you can.';

const QUESTION_KEY = /^library:(\d+):(new|moved):([a-z0-9-]+)$/;
/** What a library question is about, from its stored key. */
export interface LibraryQuestionKey { readonly librarySetId: number; readonly name: string; /** Allowed before, but it now comes from somewhere else. */ readonly moved: boolean }

/**
 * Write the key that marks a stored question as being about a library.
 * @param key The checked set, the library, and whether its origin changed.
 * @returns Text for the question's `findingKey`.
 * @example libraryQuestionKey({ librarySetId: 3, name: 'yfinance', moved: false }) // 'library:3:new:yfinance'
 */
export function libraryQuestionKey({ librarySetId, name, moved }: LibraryQuestionKey): string {
  return `library:${librarySetId}:${moved ? 'moved' : 'new'}:${name}`;
}

/**
 * Read a question's key.
 * @param findingKey The stored `findingKey`, or null.
 * @returns What the question is about, or null when it is not about a library.
 * @example parseLibraryQuestionKey('library:3:new:yfinance')?.name // 'yfinance'
 */
export function parseLibraryQuestionKey(findingKey: string | null): LibraryQuestionKey | null {
  const match = QUESTION_KEY.exec(findingKey ?? '');
  return match ? { librarySetId: Number(match[1]), moved: match[2] === 'moved', name: match[3]! } : null;
}

/** What the page shows beside a library question. */
export const LibraryQuestionSchema = Type.Object({
  name: Type.String(),
  version: Type.String(),
  /** Allowed before, but it now comes from somewhere else. */
  moved: Type.Boolean(),
  checks: Type.Array(Type.Object({ check: Type.String(), tone: Type.Union([Type.Literal('ok'), Type.Literal('note')]), text: Type.String() })),
  /** How many further libraries come with what was asked for. */
  others: Type.Integer({ minimum: 0 }),
});
export type LibraryQuestion = Static<typeof LibraryQuestionSchema>;

/** Libraries a version uses beyond the included ones. */
export const AddedLibrariesSchema = Type.Object({
  requested: Type.Array(Type.Object({ name: Type.String(), version: Type.String() })),
  /** How many further libraries came with them. */
  others: Type.Integer({ minimum: 0 }),
});
export type AddedLibraries = Static<typeof AddedLibrariesSchema>;

/**
 * List what a library set adds: the requested ones by name, the rest as a count.
 * @param records What the checks recorded for the set.
 * @returns The libraries to show a person.
 * @example summarizeLibraries(set.records).requested[0]?.name
 */
export function summarizeLibraries(records: readonly Pick<LibraryRecord, 'name' | 'version' | 'requested'>[]): AddedLibraries {
  const requested = records.filter((record) => record.requested).map(({ name, version }) => ({ name, version }));
  return { requested, others: records.length - requested.length };
}

/** Said after an added library's name and version, before a person approves code that uses it. */
export const ADDED_LIBRARY_NOTE = "added for this task. Auto-Mate can't see which sites or files it uses by itself.";

/**
 * Say how many further libraries come along.
 * @param others The count.
 * @param requested How many were asked for.
 * @returns A sentence, or null when none do.
 * @example describeOtherLibraries(12, 1) // '12 other libraries come with it.'
 */
export function describeOtherLibraries(others: number, requested = 1): string | null {
  if (others === 0) return null;
  return `${others} other ${others === 1 ? 'library comes' : 'libraries come'} with ${requested === 1 ? 'it' : 'them'}.`;
}

export const LIBRARY_STEPS = ['adding', 'added', 'refused', 'failed'] as const;
export type LibraryStep = (typeof LIBRARY_STEPS)[number];

/**
 * One line for the run's steps.
 * @param event What happened, to which libraries, and why if it did not work.
 * @returns A sentence in the application's words.
 * @example describeLibraryStep({ step: 'adding', libraries: ['yfinance'], reason: null }) // 'Adding yfinance…'
 */
export function describeLibraryStep(event: { readonly step: LibraryStep; readonly libraries: readonly string[]; readonly reason: string | null }): string {
  const names = event.libraries.join(', ') || 'a library';
  if (event.step === 'adding') return `Adding ${names}…`;
  if (event.step === 'added') return `Added ${names}.`;
  return [`Did not add ${names}.`, ...(event.reason ? [event.reason] : [])].join(' ');
}

/** `GET /api/libraries`: what the person agreed to add. */
export const AllowedLibrariesResponseSchema = Type.Object({ libraries: Type.Array(Type.Object({ name: Type.String(), origin: Type.Union([Type.String(), Type.Null()]), allowedAt: Type.String() })) });
export type AllowedLibrariesResponse = Static<typeof AllowedLibrariesResponseSchema>;
