import { afterEach, describe, expect, it } from 'vitest';
import { createWriteStream, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readTablePage, readTextPreview } from '../../artifacts/artifact-reader';
import { readSorted } from '../../artifacts/sorted-rows';
import { writeBufferedWorkbook, writeStreamingWorkbook } from '../support/workbook-fixtures';
import { startArtifactApp, type ArtifactApp } from '../support/artifact-app';
import { capturingLogger } from '../support/history-app';

const dirs: string[] = [];
const apps: ArtifactApp[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

function temp(name: string, content?: string | Buffer): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'automate-reader-'));
  dirs.push(dir);
  const file = path.join(dir, name);
  if (content !== undefined) writeFileSync(file, content);
  return file;
}
const LIMITS = { maxTableScanRows: 50_000, maxInflatedBytes: 1 << 30 };
const signal = () => new AbortController().signal;
const csvOf = (rows: number) => `id,name\n${Array.from({ length: rows }, (_, index) => `${index},row ${index}`).join('\n')}\n`;

describe('readTablePage (CSV)', () => {
  const file = () => temp('big.csv', csvOf(10_000));

  it('pages from the start, with the header as columns', async () => {
    const page = await readTablePage(file(), 'csv', 0, 100, LIMITS, signal());
    expect(page.columns).toEqual(['id', 'name']);
    expect(page.rows).toHaveLength(100);
    expect(page.rows[0]).toEqual(['0', 'row 0']);
    expect(page).toMatchObject({ offset: 0, limit: 100, hasMore: true, scannedRowsCapped: false, sheet: null, otherSheets: [] });
  });

  it('returns a partial last page, then an empty one', async () => {
    const f = file();
    const last = await readTablePage(f, 'csv', 9_950, 100, LIMITS, signal());
    expect(last.rows).toHaveLength(50);
    expect(last.rows[49]).toEqual(['9999', 'row 9999']);
    expect(last.hasMore).toBe(false);
    const past = await readTablePage(f, 'csv', 10_000, 100, LIMITS, signal());
    expect([past.rows.length, past.hasMore]).toEqual([0, false]);
  });

  it('reports hasMore false when the page ends exactly at the last row', async () => {
    const page = await readTablePage(temp('ten.csv', csvOf(10)), 'csv', 0, 10, LIMITS, signal());
    expect([page.rows.length, page.hasMore]).toEqual([10, false]);
  });

  it('truncates a 5,000-character cell at 200 and counts it', async () => {
    const page = await readTablePage(temp('wide.csv', `id,text\n1,${'x'.repeat(5_000)}\n2,short\n`), 'csv', 0, 10, LIMITS, signal());
    expect(page.columns).toEqual(['id', 'text']);
    expect(page.rows[0]![1]!.length).toBe(200);
    expect(page.rows[0]![1]!.endsWith('…')).toBe(true);
    expect(page.rows[1]).toEqual(['2', 'short']);
    expect(page.truncatedCellCount).toBe(1);
  });

  it('returns formula-prefixed cells verbatim and unmodified', async () => {
    const page = await readTablePage(temp('f.csv', 'a,b,c\n=SUM(A1),+1,@x\n"=cmd|\'/c calc\'!A1",-5,<script>alert(1)</script>\n'), 'csv', 0, 10, LIMITS, signal());
    expect(page.rows).toEqual([['=SUM(A1)', '+1', '@x'], ["=cmd|'/c calc'!A1", '-5', '<script>alert(1)</script>']]);
  });

  it('returns only the requested rows from a large CSV', async () => {
    // 4,000 rows of ~20 KB each: an 80 MB file in which the first page is a few hundred KB.
    const big = temp('huge.csv');
    const stream = createWriteStream(big);
    stream.write('id,note\n');
    const note = 'n'.repeat(20_000);
    for (let index = 0; index < 4_000; index += 1) if (!stream.write(`${index},${note}\n`)) await once(stream, 'drain');
    stream.end();
    await once(stream, 'finish');
    const page = await readTablePage(big, 'csv', 0, 10, LIMITS, signal());
    expect(page.rows).toHaveLength(10);
    expect(page.rows[0]?.[0]).toBe('0');
    expect(page.rows[9]?.[0]).toBe('9');
    expect(page.hasMore).toBe(true);
    expect(page.scannedRowsCapped).toBe(false);
    expect(page.truncatedCellCount).toBe(10);
  }, 30_000);

  it('reports the scan cap instead of a wrong hasMore', async () => {
    const page = await readTablePage(file(), 'csv', 0, 100, { ...LIMITS, maxTableScanRows: 1_000 }, signal());
    expect(page.rows).toHaveLength(100);
    expect(page.hasMore).toBe(true);
    const deep = await readTablePage(file(), 'csv', 950, 100, { ...LIMITS, maxTableScanRows: 1_000 }, signal());
    expect(deep.rows).toHaveLength(50);
    expect(deep).toMatchObject({ hasMore: false, scannedRowsCapped: true });
  });
});

describe('readTablePage (XLSX)', () => {
  it('previews the first sheet and names the others, whichever order the workbook part comes in', async () => {
    const sheets = ['Summary', 'North', 'South', 'Notes'].map((name, index) => ({ name, rows: [['region', 'total'], [name, index * 10], ['=HYPERLINK("x")', -5]] }));
    for (const write of [writeBufferedWorkbook, writeStreamingWorkbook]) {
      const file = temp(`book-${write.name}.xlsx`);
      await write(file, sheets);
      const page = await readTablePage(file, 'xlsx', 0, 100, LIMITS, signal());
      expect(page.sheet).toBe('Summary');
      expect(page.otherSheets).toEqual(['North', 'South', 'Notes']);
      expect(page.columns).toEqual(['region', 'total']);
      expect(page.rows).toEqual([['Summary', '0'], ['=HYPERLINK("x")', '-5']]);
    }
  });

  it('pages a workbook and says when more rows follow', async () => {
    const file = temp('rows.xlsx');
    await writeBufferedWorkbook(file, [{ name: 'Data', rows: [['id', 'amount'], ...Array.from({ length: 30 }, (_, index) => [index, index * 2])] }]);
    const page = await readTablePage(file, 'xlsx', 10, 5, LIMITS, signal());
    expect(page.columns).toEqual(['id', 'amount']);
    expect(page.rows.map((row) => row[0])).toEqual(['10', '11', '12', '13', '14']);
    expect(page.hasMore).toBe(true);
  });
});

describe.each([['sized headers', writeBufferedWorkbook], ['data descriptors', writeStreamingWorkbook]] as const)('choosing a sheet (%s)', (_label, write) => {
  const body = (name: string, rows: number) => ({ name, rows: [['region', 'total'], ...Array.from({ length: rows }, (_, index) => [`${name} ${index}`, index])] });
  const book = async (sheets: Parameters<typeof writeBufferedWorkbook>[1]) => { const file = temp('book.xlsx'); await write(file, sheets); return file; };

  it('reads the named sheet, past a large one, and pages within it', async () => {
    const file = await book([body('Summary', 3_000), body('North', 2), body('South', 30)]);
    const page = await readTablePage(file, 'xlsx', 10, 5, LIMITS, signal(), { sheet: 'South' });
    expect(page).toMatchObject({ sheet: 'South', columns: ['region', 'total'], offset: 10, hasMore: true });
    expect(page.rows.map((row) => row[0])).toEqual(['South 10', 'South 11', 'South 12', 'South 13', 'South 14']);
  });

  it.each(['P & L 2026', 'Año Ñandú', '売上'])('finds %s', async (name) => {
    const page = await readTablePage(await book([body('First', 1), body(name, 1)]), 'xlsx', 0, 5, LIMITS, signal(), { sheet: name });
    expect([page.sheet, page.rows]).toEqual([name, [[`${name} 0`, '0']]]);
  });

  it('shows an empty sheet without rows, and reaches the 22nd sheet', async () => {
    const file = await book([...Array.from({ length: 21 }, (_, index) => body(`S${index + 1}`, 1)), body('Last', 1), { name: 'Empty', rows: [] }]);
    expect(await readTablePage(file, 'xlsx', 0, 5, LIMITS, signal(), { sheet: 'Empty' })).toMatchObject({ sheet: 'Empty', columns: [], rows: [], hasMore: false, scannedRows: 0 });
    expect((await readTablePage(file, 'xlsx', 0, 5, LIMITS, signal(), { sheet: 'Last' })).rows).toEqual([['Last 0', '0']]);
  });

  it('refuses a name the workbook does not have, without repeating it', async () => {
    const error = await readTablePage(await book([body('First', 1)]), 'xlsx', 0, 5, LIMITS, signal(), { sheet: 'Secret' }).catch((cause: unknown) => cause);
    expect(error).toMatchObject({ code: 'VALIDATION_ERROR', message: 'This workbook has no sheet with that name.' });
  });

  it('still stops at the inflation budget, on the way to a sheet and when no sheet matches', async () => {
    const file = await book([body('Summary', 4_000), body('South', 1)]);
    for (const sheet of ['South', 'Nowhere']) await expect(readTablePage(file, 'xlsx', 0, 5, { ...LIMITS, maxInflatedBytes: 60_000 }, signal(), { sheet })).rejects.toMatchObject({ code: 'WORKBOOK_TOO_LARGE' });
  });

  it('sorts and searches the chosen sheet only', async () => {
    const file = await book([body('Summary', 30), body('South', 30)]);
    const page = await readTablePage(file, 'xlsx', 0, 3, LIMITS, signal(), { sheet: 'South', search: 'south 2', sort: 1, direction: 'desc' });
    expect(page.rows.map((row) => row[1])).toEqual(['29', '28', '27']);
    expect(page).toMatchObject({ sheet: 'South', hasMore: true, scannedRows: 30 });
  });
});

describe('searching a table', () => {
  const find = (content: string, search: string, offset = 0, limit = 10, limits = LIMITS) => readTablePage(temp('s.csv', content), 'csv', offset, limit, limits, signal(), { search });

  it('matches any column, ignoring case, and never the headings', async () => {
    const csv = 'name,city,age\nAda,Oslo,36\nBo,Paris,41\nOSLOV,Rome,52\n';
    expect((await find(csv, 'oslo')).rows).toEqual([['Ada', 'Oslo', '36'], ['OSLOV', 'Rome', '52']]);
    expect((await find(csv, 'city')).rows).toEqual([]);
  });

  it('pages through the matches, and knows when they end', async () => {
    const first = await find(csvOf(300), 'row 2', 0, 100);
    expect([first.rows.length, first.hasMore]).toEqual([100, true]);
    expect(first.scannedRows).toBeLessThan(300);
    const second = await find(csvOf(300), 'row 2', 100, 11);
    expect([second.rows.length, second.hasMore, second.rows[10]]).toEqual([11, false, ['299', 'row 299']]);
  });

  it('finds text past the 200 characters a cell shows', async () => {
    const page = await find(`id,note\n1,${'x'.repeat(500)}needle\n2,none\n`, 'needle');
    expect(page.rows.map((row) => row[0])).toEqual(['1']);
    expect(page.rows[0]![1]).not.toContain('needle');
  });

  it.each([['composed', 'caf\u00e9'], ['decomposed', 'cafe\u0301']])('finds an accented word written %s', async (_label, search) => {
    expect((await find('a,b\ncaf\u00e9,1\ncafe\u0301,2\ncafe,3\n', search)).rows.map((row) => row[1])).toEqual(['1', '2']);
  });

  it('takes pattern characters literally', async () => {
    expect((await find('a,b\nx.*[y,1\nxzzy,2\n', '.*[')).rows.map((row) => row[1])).toEqual(['1']);
  });

  it('matches numbers and dates as they are shown', async () => {
    const file = temp('typed.xlsx');
    await writeStreamingWorkbook(file, [{ name: 'Data', rows: [['amount', 'day'], [1250.5, new Date(Date.UTC(2026, 8, 14))], [7, new Date(Date.UTC(2025, 0, 1))]], formats: { 2: 'yyyy-mm-dd' } }]);
    for (const search of ['1250.5', '2026-09-14']) expect((await readTablePage(file, 'xlsx', 0, 10, LIMITS, signal(), { search })).rows).toEqual([['1250.5', '2026-09-14']]);
  });

  it('says when the window ended before anything matched', async () => {
    const page = await find(csvOf(3_000), 'row 2500', 0, 10, { ...LIMITS, maxTableScanRows: 1_000 });
    expect(page).toMatchObject({ rows: [], hasMore: false, scannedRowsCapped: true, scannedRows: 1_000 });
  });
});

describe('sorting a table', () => {
  const scrambled = (rows: number) => Array.from({ length: rows }, (_, index) => (index * 617) % rows);
  const csv = (rows: number) => `id,amount\n${scrambled(rows).map((value, index) => `${index},${value}`).join('\n')}\n`;

  it('gives any page the same rows as a fully sorted copy', async () => {
    const page = await readTablePage(temp('k.csv', csv(1_000)), 'csv', 200, 100, LIMITS, signal(), { sort: 1 });
    expect(page.rows.map((row) => row[1])).toEqual(Array.from({ length: 100 }, (_, index) => String(200 + index)));
    expect(page).toMatchObject({ hasMore: true, scannedRows: 1_000, scannedRowsCapped: false, datesSortedAsText: false });
    const last = await readTablePage(temp('k.csv', csv(1_000)), 'csv', 950, 100, LIMITS, signal(), { sort: 1, direction: 'desc' });
    expect([last.rows.length, last.rows.at(-1)![1], last.hasMore]).toEqual([50, '0', false]);
  });

  it('sorts only the rows inside the window, and says so', async () => {
    const page = await readTablePage(temp('k.csv', csv(5_000)), 'csv', 0, 500, { ...LIMITS, maxTableScanRows: 1_000 }, signal(), { sort: 1, direction: 'desc' });
    expect(page).toMatchObject({ scannedRows: 1_000, scannedRowsCapped: true, hasMore: true });
    expect(Math.max(...page.rows.map((row) => Number(row[0])))).toBeLessThan(1_000);
  });

  it('keeps file order for a column past the last one, and puts short rows last', async () => {
    const file = () => temp('r.csv', 'a,b\n3,z\n1\n2,y\n');
    expect((await readTablePage(file(), 'csv', 0, 10, LIMITS, signal(), { sort: 9 })).rows.map((row) => row[0])).toEqual(['3', '1', '2']);
    expect((await readTablePage(file(), 'csv', 0, 10, LIMITS, signal(), { sort: 1 })).rows.map((row) => row[0])).toEqual(['2', '3', '1']);
  });

  it('reports dates that can be read two ways', async () => {
    const page = await readTablePage(temp('d.csv', 'id,day\n1,03/04/2026\n2,01/12/2026\n'), 'csv', 0, 10, LIMITS, signal(), { sort: 1 });
    expect(page.datesSortedAsText).toBe(true);
  });

  it('keeps no whole row of the table: one cell of each, then the page', async () => {
    let wholeRows = 0;
    // One array for every row, emptied before the next: a kept reference would show up as a wrong page.
    async function* rows() {
      const row: string[] = [];
      for (const value of scrambled(1_000)) {
        row.splice(0, row.length, String(value), `note ${value}`);
        yield new Proxy(row, { get: (target, key) => { if (key === '1') wholeRows += 1; return Reflect.get(target, key) as unknown; } });
      }
    }
    const page = await readSorted({ first: rows(), again: rows }, { column: 0, direction: 'asc', offset: 20, limit: 5, cap: 50_000, matches: () => true });
    expect(page.rows).toEqual([20, 21, 22, 23, 24].map((value) => [String(value), `note ${value}`]));
    expect(wholeRows).toBe(5);
  });
});

describe('readTextPreview', () => {
  it('returns a small file whole', async () => {
    expect(await readTextPreview(temp('a.json', '{"a":1}'), 100)).toEqual({ text: '{"a":1}', truncated: false, byteSize: 7, previewBytes: 7 });
  });

  it('returns the head of a 40 MB file with truncation set, in bounded memory', async () => {
    const file = temp('big.txt');
    const stream = createWriteStream(file);
    const line = `${'lorem ipsum '.repeat(8)}\n`;
    for (let written = 0; written < 40 * 1024 * 1024; written += line.length) if (!stream.write(line)) await once(stream, 'drain');
    stream.end();
    await once(stream, 'finish');
    const before = process.memoryUsage().heapUsed;
    const preview = await readTextPreview(file, 5_242_880);
    const grown = process.memoryUsage().heapUsed - before;
    expect(preview.truncated).toBe(true);
    expect(preview.previewBytes).toBe(5_242_880);
    expect(preview.byteSize).toBeGreaterThanOrEqual(40 * 1024 * 1024);
    // The head (~5 MB of bytes plus its decoded string) is the whole cost; the other 35 MB are never read.
    expect(grown).toBeLessThan(40 * 1024 * 1024);
  });

  it('decodes invalid UTF-8 with replacement rather than throwing, and drops a BOM', async () => {
    const preview = await readTextPreview(temp('bad.txt', Buffer.from([0xef, 0xbb, 0xbf, 0x61, 0xff, 0x62])), 100);
    expect(preview.text).toBe('a�b');
  });

  it('turns a character cut at the cap into one replacement character', async () => {
    const preview = await readTextPreview(temp('cut.txt', 'aé'), 2);
    expect(preview).toMatchObject({ text: 'a�', truncated: true });
  });
});

describe('rows and preview routes', () => {
  async function start(...args: Parameters<typeof startArtifactApp>) {
    const app = await startArtifactApp(...args);
    apps.push(app);
    return app;
  }

  it('serves a page with the registrar\'s formula count', async () => {
    const app = await start({ 'f.csv': 'id,v\n1,=1\n2,+2\n3,3\n' }, [{ filename: 'f.csv', type: 'csv' }]);
    const [row] = await app.register();
    const page = await (await app.get(`/api/artifacts/${row!.id}/rows?offset=1&limit=2`)).json();
    expect(page).toMatchObject({ columns: ['id', 'v'], rows: [['2', '+2'], ['3', '3']], offset: 1, limit: 2, hasMore: false, formulaCellCount: 2 });
  });

  it.each(['limit=10000', 'limit=0', 'offset=-1', 'offset=abc', 'offset=1.5', 'page=2', 'sort=-1', 'sort=1.5', 'sort=0&direction=up', 'direction=asc', 'search=', `search=${'x'.repeat(201)}`, 'sheet=', 'sheet=a&sheet=b', 'sheet=Secret'])('rejects ?%s with a 400', async (query) => {
    const app = await start({ 'f.csv': 'a\n1\n' }, [{ filename: 'f.csv', type: 'csv' }]);
    const [row] = await app.register();
    const response = await app.get(`/api/artifacts/${row!.id}/rows?${query}`);
    expect(response.status).toBe(400);
    expect((await response.json() as { error: { code: string } }).error.code).toBe('VALIDATION_ERROR');
  });

  it('reads a sheet by name, and a search for a number as text', async () => {
    const book = temp('book.xlsx');
    await writeBufferedWorkbook(book, [{ name: 'North', rows: [['year', 'total'], [2023, 1]] }, { name: 'South', rows: [['year', 'total'], [2024, 2], [2025, 3]] }]);
    const app = await start({ 'book.xlsx': readFileSync(book) }, [{ filename: 'book.xlsx', type: 'xlsx' }]);
    const [row] = await app.register();
    const page = await (await app.get(`/api/artifacts/${row!.id}/rows?sheet=South&search=2024`)).json();
    expect(page).toMatchObject({ sheet: 'South', rows: [['2024', '2']] });
  });

  it('writes no search and no sheet name to the log or into an error, when it works and when it fails', async () => {
    const { logger, lines } = capturingLogger();
    const app = await start({ 'f.csv': 'a\nneedle\n' }, [{ filename: 'f.csv', type: 'csv' }], {}, undefined, logger);
    const [row] = await app.register();
    const url = `/api/artifacts/${row!.id}/rows`;
    expect((await app.get(`${url}?search=needle`)).status).toBe(200);
    for (const query of ['sheet=needle', `search=${'needle'.repeat(40)}`, 'search=needle&sort=x', 'search=needle&needle=1']) {
      const refused = await app.get(`${url}?${query}`);
      expect([refused.status, await refused.text()]).toEqual([400, expect.not.stringContaining('needle')]);
    }
    expect(lines.length).toBeGreaterThan(4);
    expect(lines.join('')).not.toContain('needle');
  });

  it('honours a lower configured page ceiling', async () => {
    const app = await start({ 'f.csv': 'a\n1\n' }, [{ filename: 'f.csv', type: 'csv' }], { maxTablePageRows: 50 });
    const [row] = await app.register();
    expect((await app.get(`/api/artifacts/${row!.id}/rows?limit=51`)).status).toBe(400);
    expect((await app.get(`/api/artifacts/${row!.id}/rows`)).status).toBe(200);
  });

  it('refuses rows for a non-table and a preview for a non-text artifact', async () => {
    const app = await start({ 'r.html': '<p>x</p>', 'i.png': Buffer.from([0x89, 0x50]) }, [{ filename: 'r.html', type: 'html' }, { filename: 'i.png', type: 'image' }]);
    const [html, image] = await app.register();
    const rows = await app.get(`/api/artifacts/${html!.id}/rows`);
    expect([rows.status, (await rows.json() as { error: { code: string } }).error.code]).toEqual([422, 'ARTIFACT_NOT_TABULAR']);
    const preview = await app.get(`/api/artifacts/${image!.id}/preview`);
    const body = await preview.json() as { error: { code: string; message: string } };
    expect([preview.status, body.error.code]).toEqual([422, 'ARTIFACT_NOT_PREVIEWABLE']);
    expect(body.error.message).toMatch(/download/i);
  });

  it('previews text with truncation, and refuses Markdown past the cap with the limit named', async () => {
    const app = await start({ 'a.txt': 'x'.repeat(2_000), 'b.md': '# '.repeat(1_000) }, [{ filename: 'a.txt', type: 'text' }, { filename: 'b.md', type: 'markdown' }], { maxPreviewBytes: 1_024 });
    const [text, markdown] = await app.register();
    expect(await (await app.get(`/api/artifacts/${text!.id}/preview`)).json()).toMatchObject({ truncated: true, previewBytes: 1_024, byteSize: 2_000 });
    const refused = await app.get(`/api/artifacts/${markdown!.id}/preview`);
    const body = await refused.json() as { error: { code: string; message: string } };
    expect([refused.status, body.error.code]).toEqual([413, 'ARTIFACT_TOO_LARGE_TO_PREVIEW']);
    expect(body.error.message).toContain('1 KB');
  });
});
