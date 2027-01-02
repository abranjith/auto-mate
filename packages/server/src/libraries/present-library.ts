import { describeLibraryChecks, parseLibraryQuestionKey, summarizeLibraries, type AddedLibraries, type LibraryQuestion } from '@automate/core';
import type { LibrarySetRepository } from '../db/repositories/library-set-repository';

type Sets = Pick<LibrarySetRepository, 'getById'>;

/**
 * What the page shows beside a question about a library.
 * @param findingKey The question's key.
 * @param askedAt When it was asked; ages are counted to then, so an answered question reads the same later.
 * @returns The checks, or undefined when the question is about something else.
 */
export function presentLibraryQuestion(sets: Sets, findingKey: string | null, askedAt: Date): LibraryQuestion | undefined {
  const about = parseLibraryQuestionKey(findingKey);
  const records = about ? sets.getById(about.librarySetId)?.records : undefined;
  const record = records?.find(({ name }) => name === about!.name);
  if (!about || !records || !record) return undefined;
  const companions = records.filter(({ requested }) => !requested);
  return { name: record.name, version: record.version, moved: about.moved, checks: describeLibraryChecks(record, companions, askedAt), others: companions.length };
}

/** The libraries a version or revision adds, or undefined when it needs only the included ones. */
export function presentAddedLibraries(sets: Sets, librarySetId: number | null): AddedLibraries | undefined {
  const set = librarySetId === null ? undefined : sets.getById(librarySetId);
  return set && summarizeLibraries(set.records);
}
