// ---------------------------------------------------------------------------
// What a map can and cannot show, said before a run starts (FEAT-122).
//
// Module invariant: pure and browser-safe. No AI, no network, no I/O. A wrong
// guess here costs one sentence on the review screen: it never blocks a task.
// ---------------------------------------------------------------------------

import type { ColumnProfile, TableProfile } from '../contracts/upload-api';

const LATITUDE_WORDS = new Set(['lat', 'latitude']);
const LONGITUDE_WORDS = new Set(['lon', 'lng', 'long', 'longitude']);

/** What can sit on a map: "map the potholes", "plot the locations". */
const PLACES = '(?:locations?|places?|sites?|stores?|shops?|branches|offices?|potholes?|addresses|points|coordinates|cities|towns|stations?|customers?|schools?|incidents?|reports?)';
const DETERMINERS = '(?:(?:the|these|those|all|all the|my|our|their|every|each)\\s+)?';
/** "map" as a thing to look at. The word boundary leaves out heatmap, treemap, and roadmap. */
const MAP_REQUESTS: readonly RegExp[] = [
  /\b(?:on|onto|over|in|as)\s+(?:an?|the)\s+(?:[a-z-]+\s+)?maps?\b/i,
  /\bmaps?\s+(?:of|showing|with)\b/i,
  /\b(?:make|create|draw|build|show|give|produce|generate|want|need|add|include|plot)\s+(?:me\s+|us\s+)?(?:an?|the)\s+(?:[a-z-]+\s+){0,2}map\b/i,
  new RegExp(`\\b(?:map|plot)\\s+(?:out\\s+)?${DETERMINERS}(?:[a-z-]+\\s+)?${PLACES}\\b(?!\\s+to\\b)`, 'i'),
];
/** Phrases that use the word for something else. They are removed before looking. */
const OTHER_MAPS = /\b(?:heat|tree|road|site|mind|process|concept)[\s-]+maps?\b/gi;

/** The words of a column name, in lowercase. `startLat` and `start_lat` both hold "lat". */
function wordsOf(name: string): readonly string[] {
  return name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^\p{L}\p{N}]+/u);
}

/** Whether a column is named like a coordinate and holds only numbers that could be one. */
function isCoordinate(column: ColumnProfile, words: ReadonlySet<string>, limit: number): boolean {
  const { stats } = column;
  return stats?.kind === 'numeric' && stats.min >= -limit && stats.max <= limit && wordsOf(column.name).some((word) => words.has(word));
}

/**
 * Whether a file says where things are, as latitude and longitude.
 *
 * @param tables The profiles of every table in the attached files.
 * @returns True when one table has both a latitude and a longitude column.
 * @example hasCoordinateColumns(profiles)
 */
export function hasCoordinateColumns(tables: readonly Pick<TableProfile, 'columns'>[]): boolean {
  return tables.some(({ columns }) => columns.some((column) => isCoordinate(column, LATITUDE_WORDS, 90)) && columns.some((column) => isCoordinate(column, LONGITUDE_WORDS, 180)));
}

/**
 * Whether a request asks to see places on a map.
 *
 * @param request The person's own words.
 * @returns True for "show them on a map"; false for "map the old codes to new names" or "a heatmap".
 * @example asksForMap('Plot the locations') // true
 */
export function asksForMap(request: string): boolean {
  const text = request.replace(OTHER_MAPS, ' ');
  return MAP_REQUESTS.some((pattern) => pattern.test(text));
}

/**
 * Say what a requested map will not do. This is the only place these sentences are written.
 *
 * @param input.request The person's own words.
 * @param input.hasCoordinates Whether the files have latitude and longitude columns.
 * @returns The sentences to show, or null when no map was asked for.
 * @example describeMapLimit({ request: 'Show them on a map', hasCoordinates: true })
 */
export function describeMapLimit({ request, hasCoordinates }: { readonly request: string; readonly hasCoordinates: boolean }): string | null {
  if (!asksForMap(request)) return null;
  if (hasCoordinates) return 'Your map will show outlines such as coastlines and borders, not streets.';
  return "You asked for a map, but Auto-Mate did not find latitude and longitude columns in your file. It can't place addresses or place names on a map, because looking them up would send your data to another service. You can still start, and the rest of your request will be done without the map. If your file holds locations in another form, go back and say which column has them.";
}
