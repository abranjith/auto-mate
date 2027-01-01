import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAMPLES, buildDisclosurePayload, classifyFindings, describeMapLimit, hasCoordinateColumns, renderDisclosureText, suggestRequests } from '@automate/core';
import { UploadProfileRepository } from '../../db/repositories/upload-profile-repository';
import { stageProfiledUpload } from '../support/generation-fixtures';
import { createTempStore, type TempStore } from '../support/ingestion-fixtures';

const FOLDER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../web/public/samples');
const stores: TempStore[] = [];
afterEach(() => { stores.splice(0).forEach((store) => store.dispose()); });
const read = (filename: string) => readFileSync(path.join(FOLDER, filename));

/** The rows of a sample, which use no quoted fields. */
function rowsOf(filename: string): Record<string, string>[] {
  const [header, ...lines] = read(filename).toString('utf8').trim().split(/\r?\n/).map((line) => line.split(','));
  return lines.map((cells) => Object.fromEntries(header!.map((name, index) => [name, cells[index] ?? ''])));
}

async function profiled(filename: string) {
  const store = createTempStore('automate-sample-'); stores.push(store);
  const upload = await stageProfiledUpload(store.connection, store.paths, { name: filename, bytes: read(filename), format: 'csv' });
  const source = new UploadProfileRepository(store.connection).getDisclosureSource(upload.id)!;
  return source;
}

const TYPES: Record<string, Record<string, string>> = {
  potholes: { report_id: 'string', road: 'string', area: 'string', severity: 'string', reported_on: 'date', repaired_on: 'date', latitude: 'decimal', longitude: 'decimal' },
  'shop-sales': { sale_date: 'date', product: 'string', category: 'string', units: 'integer', amount: 'decimal' },
};

describe('the bundled samples', () => {
  it.each(SAMPLES.map((sample) => [sample.id, sample] as const))('%s reads cleanly: right types, right row count, and no question before a run', async (id, sample) => {
    const { profiles } = await profiled(sample.filename);
    expect(profiles).toHaveLength(1);
    expect(profiles[0]!.rowCount).toBe(sample.rowCount);
    expect(Object.fromEntries(profiles[0]!.columns.map((column) => [column.name, column.inferredType]))).toEqual(TYPES[id]);
    expect(classifyFindings(profiles).required).toEqual([]);
    expect(suggestRequests([profiles]).length).toBeGreaterThanOrEqual(2);
  });

  it('the text setup shows is exactly what would be sent for the pothole file', async () => {
    const source = await profiled('potholes.csv');
    await expect(renderDisclosureText([buildDisclosurePayload(source.upload, source.profiles)])).toMatchFileSnapshot('../../../../web/src/components/setup/potholes-sent.txt');
  });

  it('the pothole request asks for a map, and its file has the coordinates for one', async () => {
    const { profiles } = await profiled('potholes.csv');
    expect(hasCoordinateColumns(profiles)).toBe(true);
    expect(describeMapLimit({ request: SAMPLES.find(({ id }) => id === 'potholes')!.request, hasCoordinates: true })).toContain('not streets');
  });

  it('the pothole file gives the answer the page promises', () => {
    const rows = rowsOf('potholes.csv');
    const unique = [...new Map(rows.map((row) => [JSON.stringify(row), row])).values()];
    expect(rows.length - unique.length).toBe(3);
    const named = unique.filter((row) => row.road!.trim() !== '');
    expect(unique.length - named.length).toBe(2);
    // More than six months before 30 June 2026 is before 30 December 2025.
    const waiting = named.filter((row) => row.repaired_on === '' && row.reported_on! < '2025-12-30');
    expect(waiting).toHaveLength(9);
    expect(SAMPLES.find(({ id }) => id === 'potholes')?.expected).toContain('9');
    expect(new Set(named.map((row) => row.severity!.toLowerCase())).size).toBeLessThan(new Set(named.map((row) => row.severity)).size);
  });
});
