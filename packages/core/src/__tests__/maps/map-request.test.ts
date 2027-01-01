import { describe, expect, it } from 'vitest';
import type { ColumnProfile } from '../../contracts/upload-api';
import { asksForMap, describeMapLimit, hasCoordinateColumns } from '../../maps/map-request';

/** A number column with these bounds. */
function numbers(name: string, min: number, max: number): ColumnProfile {
  return { position: 0, name, originalName: null, inferredType: 'decimal', typeConfidence: 1, isMixedType: false, nullCount: 0, blankCount: 0, valueCount: 5, distinctCount: 5, isHighCardinality: false, stats: { kind: 'numeric', min, max, mean: 0, stddev: 1, median: 0, p25: 0, p75: 0, approximate: false }, topValues: null };
}
const words = (name: string): ColumnProfile => ({ ...numbers(name, 0, 0), inferredType: 'string', stats: { kind: 'string', minLength: 1, maxLength: 40, meanLength: 20 } });
const table = (...columns: ColumnProfile[]) => ({ columns });
const pair = (lat: string, lon: string) => table(numbers(lat, 41.6, 42), numbers(lon, -88, -87.5));

describe('asksForMap', () => {
  it.each([
    'Show them on a map', 'Put the potholes on the map by severity', 'Give me a map of every store', 'make a map', 'Map the potholes', 'Plot the locations',
    'I want an interactive map colored by status', 'Visualize the data on a map with pot hole locations and severity levels', 'Clean the list, then create a map showing what is left', 'Plot all the open incidents by area', 'MAP OF THE SITES',
  ])('yes: %s', (request) => { expect(asksForMap(request)).toBe(true); });

  it.each([
    'Map the old codes to new names', 'Make a heatmap of sales by hour', 'Show a treemap of spending', 'Build a roadmap for next year', 'Draw a heat map of visits', 'Use the mapping in the second sheet',
    'Map customers to their account managers', 'Plot the totals by month', 'Map each category to a group', 'Remove the duplicates', '',
  ])('no: %s', (request) => { expect(asksForMap(request)).toBe(false); });
});

describe('hasCoordinateColumns', () => {
  it.each([['lat', 'lon'], ['Latitude', 'Longitude'], ['start_lat', 'start_lng'], ['GPS Lat', 'GPS Long'], ['startLat', 'startLng'], ['LATITUDE', 'LONG']])('finds %s and %s', (lat, lon) => {
    expect(hasCoordinateColumns([pair(lat, lon)])).toBe(true);
  });

  it('finds the pair in any table, and accepts the edges of the world', () => {
    expect(hasCoordinateColumns([table(words('name')), pair('lat', 'lon')])).toBe(true);
    expect(hasCoordinateColumns([table(numbers('lat', -90, 90), numbers('lon', -180, 180))])).toBe(true);
  });

  it.each([
    ['only one of the pair', [table(numbers('lat', 41, 42), words('address'))]],
    ['a pair split across two tables', [table(numbers('lat', 41, 42)), table(numbers('lon', -88, -87))]],
    ['a text column that only sounds like one', [table(numbers('lat', 41, 42), words('long description'))]],
    ['a latitude that reaches 200', [table(numbers('lat', 41, 200), numbers('lon', -88, -87))]],
    ['a longitude past the edge', [table(numbers('lat', 41, 42), numbers('lon', -180.1, -87))]],
    ['an empty column', [table({ ...numbers('lat', 0, 0), inferredType: 'empty', stats: null, valueCount: 0 }, numbers('lon', -88, -87))]],
    ['words that only contain the letters', [pair('plate', 'colony')]],
    ['no table at all', []],
  ] as const)('does not accept %s', (_name, tables) => { expect(hasCoordinateColumns(tables)).toBe(false); });
});

describe('describeMapLimit', () => {
  it('says nothing when no map was asked for', () => {
    expect(describeMapLimit({ request: 'Total the sales', hasCoordinates: true })).toBeNull();
    expect(describeMapLimit({ request: 'Total the sales', hasCoordinates: false })).toBeNull();
  });

  it('says there are no streets, or why there will be no map', () => {
    expect(describeMapLimit({ request: 'Show them on a map', hasCoordinates: true })).toBe('Your map will show outlines such as coastlines and borders, not streets.');
    expect(describeMapLimit({ request: 'Show them on a map', hasCoordinates: false })).toBe("You asked for a map, but Auto-Mate did not find latitude and longitude columns in your file. It can't place addresses or place names on a map, because looking them up would send your data to another service. You can still start, and the rest of your request will be done without the map. If your file holds locations in another form, go back and say which column has them.");
  });
});
