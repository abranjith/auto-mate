// Builds the outline map that `automate_map.py` draws on (FEAT-122).
//
// A maintainer runs this with `pnpm basemap:build`. The application, the tests,
// and CI never do: they read the committed file. Every download is checked
// against a pinned SHA-256 before anything is written.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const NATURAL_EARTH_VERSION = '5.1.2';
const SOURCE_URL = `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v${NATURAL_EARTH_VERSION}/geojson/`;
const OUTPUT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'runtime', 'support');

/** The pinned source files and the SHA-256 each must have. */
const SOURCES = {
  ne_50m_land: 'e874b27a51d146452be360cafb3cc50c86001074a67d534113e6534682f9826b',
  ne_50m_lakes: 'd350b75978b26fe839b797c2c529b2fb8f47fb3983c03f4964e36d5df9378a52',
  ne_50m_admin_0_boundary_lines_land: '2faac4f6b34386f3d21b6e018cf151f241f00e5c936d44dd17d7d9bfb147fa48',
  ne_50m_admin_1_states_provinces_lines: '72cca93c850d412628a5da4bc5ebfe21ba4d376eb34611bde6b623ee73f0fdcf',
  ne_10m_land: '1ac90796408bc6ad6911d69448485d3c4dbf2190370080368a09976e1c9f7416',
  ne_10m_lakes: '2d036f53dedec578001c5c30c2959ee7d4eebc1306900fa4367c49929ec8f2d9',
  ne_10m_admin_0_boundary_lines_land: '74d9c16229c095fde65943a9919e337682f044bcebccb120764f38edf3b70f4a',
  ne_10m_admin_1_states_provinces_lines: '1a1f30ccaaf4cc9c4bde34266f0b8cbb955d3a4cf254b756912255f2ec7c75b6',
  ne_10m_populated_places_simple: 'fd3fa867a320cbd5c5b6bb5bc550afeec2939fb2cef688e508007282a55ac42f',
};

/** The two levels of detail. `tolerance` is in degrees; 0 keeps every point. */
const TIERS = {
  region: { prefix: 'ne_50m', scale: 100, tolerance: 0 },
  local: { prefix: 'ne_10m', scale: 1000, tolerance: 0.005 },
};
const LAYERS = { land: 'land', lakes: 'lakes', borders: 'admin_0_boundary_lines_land', states: 'admin_1_states_provinces_lines' };
const FILLED_LAYERS = new Set(['land', 'lakes']);
const MIN_RING_POINTS = 4;
const MIN_LINE_POINTS = 2;

/**
 * Refuse bytes that are not the pinned file.
 * @param {string} name The source file, named in the error.
 * @param {Uint8Array} bytes What was downloaded.
 * @param {string} expected The pinned SHA-256 in lowercase hex.
 * @throws {Error} When the bytes differ.
 */
export function assertChecksum(name, bytes, expected) {
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== expected) throw new Error(`${name}: expected SHA-256 ${expected} but got ${actual}. Nothing was written.`);
}

/** Squared distance from a point to a segment, in degrees. */
function squaredDistance([x, y], [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const along = length === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length));
  return (x - ax - along * dx) ** 2 + (y - ay - along * dy) ** 2;
}

/**
 * Drop points that lie within `tolerance` of the line around them
 * (Douglas-Peucker). It uses a stack, because the longest coastlines are too
 * deep for recursion. The first and last points are always kept.
 * @param {number[][]} points Longitude and latitude pairs.
 * @param {number} tolerance Largest allowed error in degrees; 0 keeps every point.
 * @returns {number[][]} The kept points, in order.
 */
export function simplify(points, tolerance) {
  if (tolerance <= 0 || points.length < 3) return points;
  const keep = new Set([0, points.length - 1]);
  const stack = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop();
    let farthest = -1;
    let worst = tolerance * tolerance;
    for (let index = first + 1; index < last; index += 1) {
      const distance = squaredDistance(points[index], points[first], points[last]);
      if (distance > worst) { worst = distance; farthest = index; }
    }
    if (farthest < 0) continue;
    keep.add(farthest);
    stack.push([first, farthest], [farthest, last]);
  }
  return points.filter((_, index) => keep.has(index));
}

/**
 * Store a shape as whole numbers: the first point, then the step to each next
 * one. Points that round to the one before them are dropped.
 * @param {number[][]} points Longitude and latitude pairs.
 * @param {number} scale Stored value = degrees x scale.
 * @returns {number[]} `[x0, y0, dx1, dy1, ...]`.
 */
export function encodeShape(points, scale) {
  const encoded = [];
  let previous = [0, 0];
  for (const [longitude, latitude] of points) {
    const next = [Math.round(longitude * scale), Math.round(latitude * scale)];
    const step = [next[0] - previous[0], next[1] - previous[1]];
    if (encoded.length > 0 && step[0] === 0 && step[1] === 0) continue;
    encoded.push(...step);
    previous = next;
  }
  return encoded;
}

/**
 * Undo `encodeShape`.
 * @param {number[]} shape An encoded shape.
 * @param {number} scale The scale it was stored with.
 * @returns {number[][]} Longitude and latitude pairs in degrees.
 */
export function decodeShape(shape, scale) {
  const points = [];
  let x = 0;
  let y = 0;
  for (let index = 0; index < shape.length; index += 2) {
    x += shape[index];
    y += shape[index + 1];
    points.push([x / scale, y / scale]);
  }
  return points;
}

/** The outer rings or lines of one GeoJSON geometry. Holes are left out. */
function partsOf(geometry) {
  switch (geometry?.type) {
    case 'Polygon': return [geometry.coordinates[0]];
    case 'MultiPolygon': return geometry.coordinates.map((polygon) => polygon[0]);
    case 'LineString': return [geometry.coordinates];
    case 'MultiLineString': return geometry.coordinates;
    default: return [];
  }
}

/**
 * Turn one GeoJSON file into encoded shapes.
 * @param {{ features: { geometry: unknown }[] }} collection The parsed file.
 * @param {{ scale: number, tolerance: number }} tier The level of detail.
 * @param {boolean} filled Whether the shapes are areas rather than lines.
 * @returns {number[][]} Encoded shapes; those too small to draw are dropped.
 */
export function encodeLayer(collection, tier, filled) {
  const minimum = (filled ? MIN_RING_POINTS : MIN_LINE_POINTS) * 2;
  return collection.features
    .flatMap(({ geometry }) => partsOf(geometry))
    .map((points) => encodeShape(simplify(points, tier.tolerance), tier.scale))
    .filter((shape) => shape.length >= minimum);
}

/** Town names with their position, importance (lower matters more), and population. */
function encodePlaces(collection) {
  const round = (value) => Math.round(value * 1000) / 1000;
  return collection.features
    .map(({ properties, geometry }) => [properties.name, round(geometry.coordinates[0]), round(geometry.coordinates[1]), properties.scalerank, properties.pop_max])
    .sort((a, b) => a[3] - b[3] || b[4] - a[4] || (a[0] < b[0] ? -1 : 1));
}

/** Download every source and check it. Nothing is written until all have passed. */
async function download() {
  const entries = await Promise.all(Object.entries(SOURCES).map(async ([name, expected]) => {
    const response = await globalThis.fetch(`${SOURCE_URL}${name}.geojson`);
    if (!response.ok) throw new Error(`${name}: the download answered ${response.status}. Nothing was written.`);
    const bytes = Buffer.from(await response.arrayBuffer());
    assertChecksum(name, bytes, expected);
    return [name, JSON.parse(bytes.toString('utf8'))];
  }));
  return Object.fromEntries(entries);
}

/** Compress with a fixed "unknown system" marker, so the platform that built the file does not show in it. */
function compress(text) {
  const bytes = gzipSync(Buffer.from(text, 'utf8'), { level: 9 });
  bytes[9] = 255;
  return bytes;
}

/** The source, version, and licence note that ships beside the outline. */
function renderNotice() {
  return `<!-- Generated by pnpm basemap:build. Edit packages/server/scripts/build-basemap.mjs instead. -->

# Outline map data

\`basemap.json.gz\` is made from Natural Earth ${NATURAL_EARTH_VERSION}.

- **Source:** <${SOURCE_URL}>
- **Project:** <https://www.naturalearthdata.com/>
- **Licence:** public domain. Natural Earth allows any use, including changes and commercial use, and asks for no permission or credit. See <https://www.naturalearthdata.com/about/terms-of-use/>.
- **Borders:** they follow Natural Earth's choices and may differ from an official view.

## Files used

${Object.keys(SOURCES).map((name) => `- \`${name}.geojson\``).join('\n')}

Only outer edges are kept, so an island inside a lake is not shown. The detailed level is simplified to ${TIERS.local.tolerance} degrees.

## Rebuild

Run \`pnpm basemap:build\` from the repository root. It needs a network connection and checks every download against a pinned SHA-256.
When the contents change, raise \`MAP_SUPPORT.version\` in \`packages/server/src/execution/dependency-policy.ts\`.
`;
}

/** Download, convert, and write the outline and its notice. */
async function main() {
  const files = await download();
  const tiers = Object.fromEntries(Object.entries(TIERS).map(([name, tier]) => [name, {
    scale: tier.scale,
    layers: Object.fromEntries(Object.entries(LAYERS).map(([layer, suffix]) => [layer, encodeLayer(files[`${tier.prefix}_${suffix}`], tier, FILLED_LAYERS.has(layer))])),
  }]));
  const text = JSON.stringify({ format: 1, source: `Natural Earth ${NATURAL_EARTH_VERSION}`, tiers, places: encodePlaces(files.ne_10m_populated_places_simple) });
  const packed = compress(text);
  mkdirSync(OUTPUT_DIR, { recursive: true });
  writeFileSync(path.join(OUTPUT_DIR, 'basemap.json.gz'), packed);
  writeFileSync(path.join(OUTPUT_DIR, 'NATURAL-EARTH.md'), renderNotice());
  process.stdout.write(`basemap.json.gz: ${packed.length} bytes compressed, ${Buffer.byteLength(text)} uncompressed\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
