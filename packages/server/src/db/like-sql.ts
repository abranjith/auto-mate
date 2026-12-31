/**
 * Escape a person's words for `LIKE ? ESCAPE '\'`, so that `%` and `_` match only themselves.
 * @param value The words to look for.
 * @returns The same words, safe to put between two `%`.
 */
export const escapeLike = (value: string): string => value.replace(/[\\%_]/g, '\\$&');
