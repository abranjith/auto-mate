import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AutoMateError, type TablePage } from '@automate/core';
import type { TableQuery } from '../../../api/artifact-queries';
import { TableViewer, type TableViewerProps } from '../../../components/artifacts/table-viewer';
import { ds } from '../../../design-system/tokens';
import { deferred } from '../../support/deferred';
import { HOSTILE } from './artifact-fixtures';

afterEach(cleanup);

const page = (overrides: Partial<TablePage> = {}): TablePage => ({ columns: ['region', 'total'], rows: [['North', '10'], ['South', '20']], offset: 0, limit: 2, hasMore: false, scannedRows: 2, scannedRowsCapped: false, datesSortedAsText: false, truncatedCellCount: 0, sheet: null, otherSheets: [], formulaCellCount: null, ...overrides });
type Load = TableViewerProps['load'];
/** The viewer over a scripted reader, in strict mode as in the app. */
function show(answer: (query: TableQuery) => Partial<TablePage> | Promise<TablePage> = () => ({}), props: Partial<TableViewerProps> = {}) {
  const load = vi.fn<Load>((query) => { const result = answer(query); return result instanceof Promise ? result : Promise.resolve(page(result)); });
  const view = render(<TableViewer label="Totals" load={load} pageSize={2} {...props} />, { reactStrictMode: true });
  return { ...view, load, last: () => load.mock.lastCall![0] };
}
const ready = () => screen.findByRole('region', { name: 'Table: Totals' });
const sortBy = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const searchFor = async (text: string) => { await userEvent.type(screen.getByRole('searchbox', { name: 'Search this table' }), text); };

describe('the table', () => {
  it('sits in a scroll area of its own, with a name, that the keyboard can reach', async () => {
    show();
    const area = await ready();
    expect(area.contains(screen.getByRole('table'))).toBe(true);
    expect(area.tabIndex).toBe(0);
  });

  it('pages forward and back', async () => {
    const { last } = show(({ offset }) => (offset === 0 ? { hasMore: true } : { offset: 2, rows: [['East', '30']] }));
    await ready();
    expect(screen.getByText('Rows 1–2')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Previous' }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('East')).toBeTruthy();
    expect([screen.getByText('Rows 3–3') !== null, last()]).toEqual([true, { offset: 2, limit: 2 }]);
    expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Previous' }));
    expect(await screen.findByText('North')).toBeTruthy();
  });

  it('aligns columns of numbers right, blanks aside, and everything else left', async () => {
    show(() => ({ columns: ['region', 'total', 'code', 'empty'], rows: [['North', '10', '0012', ''], ['South', '', '7', '']] }));
    const cells = within(await ready()).getAllByRole('columnheader').map((cell) => cell.className);
    expect(cells).toEqual([ds.tableHeaderCell, ds.tableHeaderCellNumber, ds.tableHeaderCell, ds.tableHeaderCell]);
    expect(screen.getByText('10').className).toBe(ds.tableCellNumber);
  });

  it('shows a formula-looking cell as that literal string', async () => {
    const { container } = show(() => ({ rows: [[HOSTILE[3], HOSTILE[0]]] }));
    expect((await screen.findByText(HOSTILE[3])).title).toBe('Shown as text. It is not run as a formula.');
    expect(screen.getByText(HOSTILE[0])).toBeTruthy();
    expect(container.querySelector('script')).toBeNull();
  });

  it('keeps the first column in view only at full size', async () => {
    const { unmount } = show(() => ({}), { size: 'page' });
    expect((await ready()).className).toBe(ds.tableScrollFull);
    unmount();
    show();
    expect((await ready()).className).toBe(ds.tableScroll);
  });

  it('says what the page leaves out, and how to get the rest', async () => {
    const { unmount } = show(() => ({ scannedRowsCapped: true, scannedRows: 50_000, truncatedCellCount: 1 }));
    expect(await screen.findByText('Only the first 50,000 rows are shown here. Download the file to see the rest.')).toBeTruthy();
    expect(screen.getByText('Long cells are cut at 200 characters here; the file has them in full.')).toBeTruthy();
    unmount();
    show(() => ({ scannedRowsCapped: true, scannedRows: 50_000 }), { wholeFile: 'Open the file on your computer to' });
    expect(await screen.findByText('Only the first 50,000 rows are shown here. Open the file on your computer to see the rest.')).toBeTruthy();
  });

  it.each([
    [new Error('The file for output 1 is no longer on this computer.'), 'The file for output 1 is no longer on this computer.'],
    [new AutoMateError('WORKBOOK_TOO_LARGE', 'Too many bytes.'), 'This file is too large to show here.'],
    ['odd', 'This table could not be shown.'],
  ])('turns a file that cannot be read into one sentence, with nothing to search (%#)', async (cause, sentence) => {
    show(() => Promise.reject(cause as Error));
    expect((await screen.findByRole('alert')).textContent).toBe(sentence);
    expect(screen.queryByRole('search')).toBeNull();
  });
});

describe('sheets', () => {
  const book = ({ sheet, offset }: TableQuery): Partial<TablePage> => ({ sheet: sheet ?? 'Summary', rows: [[`${sheet ?? 'Summary'} row`, '1']], hasMore: true, otherSheets: sheet || offset ? [] : ['North & East', '売上'] });
  const choose = (name: string) => userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sheet' }), name);

  it('offers no Sheet for a CSV or a workbook with one sheet', async () => {
    const { unmount } = show();
    await ready();
    expect(screen.queryByRole('combobox')).toBeNull();
    unmount();
    show(() => ({ sheet: 'Only' }));
    await ready();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('lists the shown sheet, then the others, and keeps the list when later pages leave it out', async () => {
    show(book);
    await ready();
    const names = () => within(screen.getByRole('combobox', { name: 'Sheet' })).getAllByRole('option').map((option) => option.textContent);
    expect(names()).toEqual(['Summary', 'North & East', '売上']);
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await choose('売上');
    expect(await screen.findByText('売上 row')).toBeTruthy();
    expect(names()).toEqual(['Summary', 'North & East', '売上']);
  });

  it('starts a new sheet at its first row, without the sort and search of the last one', async () => {
    const { last } = show(book);
    await ready();
    await searchFor('row{Enter}');
    await sortBy('total');
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(last()).toEqual({ offset: 2, limit: 2, search: 'row', sort: 1, direction: 'asc' }));
    await choose('North & East');
    expect(await screen.findByText('North & East row')).toBeTruthy();
    expect(last()).toEqual({ offset: 0, limit: 2, sheet: 'North & East' });
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
  });

  it('stops a slow read of the last sheet, and never shows its late answer', async () => {
    const slow = deferred<TablePage>();
    const { load } = show((query) => (query.sheet === '売上' ? slow.promise : book(query)));
    await ready();
    await choose('売上');
    const signal = load.mock.lastCall![1];
    expect(signal.aborted).toBe(false);
    await choose('North & East');
    expect(signal.aborted).toBe(true);
    expect(await screen.findByText('North & East row')).toBeTruthy();
    await act(async () => slow.resolve(page({ rows: [['late', '1']] })));
    expect(screen.queryByText('late')).toBeNull();
  });

  it('shows the formula note only for the first stored sheet, the one it counted', async () => {
    show(book, { notice: '3 cells start with =' });
    await ready();
    expect(screen.getByText('3 cells start with =')).toBeTruthy();
    await choose('売上');
    await screen.findByText('売上 row');
    expect(screen.queryByText('3 cells start with =')).toBeNull();
    await choose('Summary');
    expect(await screen.findByText('3 cells start with =')).toBeTruthy();
  });
});

describe('search', () => {
  it('starts on Enter or a click, not while typing, for the trimmed words, from the first row', async () => {
    const { load, last } = show(() => ({ hasMore: true }));
    await ready();
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    const before = load.mock.calls.length;
    await searchFor('  sales ');
    expect(load).toHaveBeenCalledTimes(before);
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(last()).toEqual({ offset: 0, limit: 2, search: 'sales' }));
  });

  it('clears with Clear, which puts the keyboard back in the field, or with an empty search', async () => {
    const { last } = show();
    await ready();
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
    await searchFor('x{Enter}');
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(last()).toEqual({ offset: 0, limit: 2 });
    expect([document.activeElement, (screen.getByRole('searchbox') as HTMLInputElement).value]).toEqual([screen.getByRole('searchbox'), '']);
    await searchFor('y{Enter}');
    await waitFor(() => expect(last().search).toBe('y'));
    await userEvent.clear(screen.getByRole('searchbox'));
    await userEvent.type(screen.getByRole('searchbox'), '  {Enter}');
    await waitFor(() => expect(last()).toEqual({ offset: 0, limit: 2 }));
  });

  it('says that nothing matched, and that only part of the file was searched', async () => {
    show(({ search }) => (search ? { rows: [], scannedRowsCapped: true, scannedRows: 50_000 } : {}));
    await ready();
    await searchFor('zebra{Enter}');
    expect(await screen.findByText('No rows contain "zebra".')).toBeTruthy();
    expect(screen.getByText('Only the first 50,000 rows were searched. Download the file to search the rest.')).toBeTruthy();
    expect(screen.queryByText(/rows are shown here/)).toBeNull();
  });

  it.each(HOSTILE)('shows a search for %s as plain text', async (term) => {
    const { container } = show(({ search }) => (search ? { rows: [] } : {}));
    await ready();
    await userEvent.click(screen.getByRole('searchbox'));
    await userEvent.paste(term);
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByText(`No rows contain "${term}".`)).toBeTruthy();
    expect(container.querySelector('script, img')).toBeNull();
  });

  it('keeps the search there to change when it fails', async () => {
    show(({ search }) => (search ? Promise.reject(new Error('The search failed.')) : {}));
    await ready();
    await searchFor('x{Enter}');
    expect((await screen.findByRole('alert')).textContent).toBe('The search failed.');
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(await screen.findByText('North')).toBeTruthy();
  });
});

describe('sorting', () => {
  const sorted = () => screen.getAllByRole('columnheader').map((cell) => cell.getAttribute('aria-sort'));

  it('goes up, down, and back to the file order, each time from the first row', async () => {
    const { last } = show(() => ({ hasMore: true }));
    await ready();
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(sorted()).toEqual(['none', 'none']);
    await sortBy('total');
    await waitFor(() => expect(last()).toEqual({ offset: 0, limit: 2, sort: 1, direction: 'asc' }));
    expect(sorted()).toEqual(['none', 'ascending']);
    await sortBy('total');
    await waitFor(() => expect(last()).toEqual({ offset: 0, limit: 2, sort: 1, direction: 'desc' }));
    expect(sorted()).toEqual(['none', 'descending']);
    await sortBy('total');
    await waitFor(() => expect(last()).toEqual({ offset: 0, limit: 2 }));
    expect(sorted()).toEqual(['none', 'none']);
    await sortBy('total');
    await sortBy('region');
    await waitFor(() => expect(last()).toEqual({ offset: 0, limit: 2, sort: 0, direction: 'asc' }));
  });

  it('shows the first of the new rows, with the same columns in view', async () => {
    show(({ sort }) => (sort === undefined ? {} : { rows: [['Sorted', '1']] }));
    const area = await ready();
    area.scrollTop = 300;
    area.scrollLeft = 200;
    await sortBy('total');
    await screen.findByText('Sorted');
    expect([area.scrollTop, area.scrollLeft]).toEqual([0, 200]);
  });

  it('says when it used only part of the file, and when dates stayed text, and only then', async () => {
    const PART = 'Sorted using only the first 50,000 rows. Download the file to sort all of it.';
    const DATES = 'Some dates in this column could be read two ways, so it is sorted as text.';
    show(({ sort }) => (sort === 1 ? { scannedRowsCapped: true, scannedRows: 50_000 } : sort === 0 ? { datesSortedAsText: true } : {}));
    await ready();
    expect([screen.queryByText(PART), screen.queryByText(DATES)]).toEqual([null, null]);
    await sortBy('total');
    expect(await screen.findByText(PART)).toBeTruthy();
    expect(screen.queryByText(DATES)).toBeNull();
    await sortBy('region');
    expect(await screen.findByText(DATES)).toBeTruthy();
    expect(screen.queryByText(PART)).toBeNull();
  });
});
