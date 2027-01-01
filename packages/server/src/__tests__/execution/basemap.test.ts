// The committed outline map (FEAT-122) and the pure steps that build it. The
// builder itself needs a network connection, so only its functions run here.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

type Point = readonly [number, number];
interface Builder {
  assertChecksum(name: string, bytes: Uint8Array, expected: string): void;
  simplify(points: readonly Point[], tolerance: number): Point[];
  encodeShape(points: readonly Point[], scale: number): number[];
  decodeShape(shape: readonly number[], scale: number): Point[];
  encodeLayer(collection: unknown, tier: { scale: number; tolerance: number }, filled: boolean): number[][];
}
interface Basemap {
  readonly format: number;
  readonly source: string;
  readonly tiers: Record<'region' | 'local', { scale: number; layers: Record<'land' | 'lakes' | 'borders' | 'states', number[][]> }>;
  readonly places: [string, number, number, number, number][];
}

const SERVER = path.resolve(import.meta.dirname, '../../..');
// A variable keeps TypeScript from asking for types the plain script does not have.
const BUILDER_URL = new URL('../../../scripts/build-basemap.mjs', import.meta.url).href;
const { assertChecksum, simplify, encodeShape, decodeShape, encodeLayer } = await import(/* @vite-ignore */ BUILDER_URL) as Builder;
const packed = readFileSync(path.join(SERVER, 'runtime', 'support', 'basemap.json.gz'));
const unpacked = gunzipSync(packed);
const basemap = JSON.parse(unpacked.toString('utf8')) as Basemap;

/** Whether a point is inside a ring, by counting the edges to its right. */
function contains(ring: readonly Point[], [x, y]: Point): boolean {
  let inside = false;
  ring.forEach(([ax, ay], index) => {
    const [bx, by] = ring[(index + 1) % ring.length]!;
    if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  });
  return inside;
}

describe('the committed outline', () => {
  it('has the format the helper reads, both levels of detail, and the towns', () => {
    expect([basemap.format, basemap.source]).toEqual([1, 'Natural Earth 5.1.2']);
    expect([basemap.tiers.region.scale, basemap.tiers.local.scale]).toEqual([100, 1000]);
    for (const tier of Object.values(basemap.tiers)) for (const layer of ['land', 'lakes', 'borders', 'states'] as const) expect(tier.layers[layer].length, layer).toBeGreaterThan(0);
    expect(basemap.places.length).toBeGreaterThan(7000);
  });

  it('keeps every point on the globe, allowing one rounding step', () => {
    for (const { scale, layers } of Object.values(basemap.tiers)) {
      let [widest, tallest] = [0, 0];
      for (const shape of Object.values(layers).flat()) for (const [x, y] of decodeShape(shape, scale)) { widest = Math.max(widest, Math.abs(x)); tallest = Math.max(tallest, Math.abs(y)); }
      expect(widest).toBeLessThanOrEqual(180 + 1 / scale);
      expect(tallest).toBeLessThanOrEqual(90 + 1 / scale);
    }
  });

  it('stays within its size limits', () => {
    expect(packed.length).toBeLessThanOrEqual(3 * 1024 * 1024);
    expect(unpacked.length).toBeLessThanOrEqual(8 * 1024 * 1024);
  });

  it('knows where Chicago, Kansas, and the middle of the Atlantic are', () => {
    const chicago = basemap.places.find(([name]) => name === 'Chicago')!;
    expect(Math.abs(chicago[2] - 41.85)).toBeLessThan(0.1);
    expect(Math.abs(chicago[1] + 87.65)).toBeLessThan(0.1);
    const { scale, layers } = basemap.tiers.region;
    const land = layers.land.map((shape) => decodeShape(shape, scale));
    expect(land.some((ring) => contains(ring, [-98.5, 38.5]))).toBe(true);
    expect(land.some((ring) => contains(ring, [-35, 30]))).toBe(false);
  });
});

describe('the steps that build it', () => {
  it('returns a shape to the degrees it came from', () => {
    const shape = [[-87.65, 41.85], [-87.6, 41.9], [-87.7, 41.95]] as const;
    expect(encodeShape(shape, 100)).toEqual([-8765, 4185, 5, 5, -10, 5]);
    expect(decodeShape([-8765, 4185, 5, 5, -10, 5], 100)).toEqual(shape);
  });

  it('simplifies a straight line to its ends and keeps a bend larger than the tolerance', () => {
    expect(simplify([[0, 0], [1, 0.001], [2, 0], [3, 0]], 0.005)).toEqual([[0, 0], [3, 0]]);
    expect(simplify([[0, 0], [1, 0.01], [2, 0]], 0.005)).toEqual([[0, 0], [1, 0.01], [2, 0]]);
    expect(simplify([[0, 0], [1, 0], [2, 0]], 0)).toHaveLength(3);
  });

  it('keeps the first and last points of a closed ring', () => {
    const ring = [[0, 0], [0.5, 0], [1, 0], [1, 1], [0, 1], [0, 0]] as const;
    expect(simplify(ring, 0.005)).toEqual([[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]);
  });

  it('drops points that round to the one before, and areas too small to draw', () => {
    expect(encodeShape([[1, 1], [1.001, 1.001], [1.1, 1]], 10)).toEqual([10, 10, 1, 0]);
    const speck = { features: [{ geometry: { type: 'Polygon', coordinates: [[[1, 1], [1.001, 1], [1, 1.001], [1, 1]]] } }, { geometry: null }] };
    expect(encodeLayer(speck, { scale: 10, tolerance: 0 }, true)).toEqual([]);
  });

  it('leaves out holes and splits shapes that have several parts', () => {
    const square = (at: number) => [[at, at], [at + 1, at], [at + 1, at + 1], [at, at + 1], [at, at]];
    const areas = { features: [{ geometry: { type: 'MultiPolygon', coordinates: [[square(0), square(0.2)], [square(5)]] } }] };
    expect(encodeLayer(areas, { scale: 1, tolerance: 0 }, true).map((shape) => shape.slice(0, 2))).toEqual([[0, 0], [5, 5]]);
    const lines = { features: [{ geometry: { type: 'MultiLineString', coordinates: [[[0, 0], [1, 1]], [[3, 3], [4, 4]]] } }] };
    expect(encodeLayer(lines, { scale: 1, tolerance: 0 }, false)).toEqual([[0, 0, 1, 1], [3, 3, 1, 1]]);
  });

  it('rejects one changed byte and names the file', () => {
    const abc = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
    expect(() => assertChecksum('ne_50m_land', Buffer.from('abc'), abc)).not.toThrow();
    expect(() => assertChecksum('ne_50m_land', Buffer.from('abd'), abc)).toThrow(/ne_50m_land.*Nothing was written/);
  });
});
