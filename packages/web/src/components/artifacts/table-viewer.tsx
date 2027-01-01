// The one table viewer, for outputs and attached files (FEAT-124). Pages are
// read on the server, so a very large file never becomes a very large fetch.
// Every cell renders as literal text: a leading =, +, -, or @ displays as itself.

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AutoMateError, DEFAULT_TABLE_PAGE_ROWS, ERROR_CODES, MAX_TABLE_SEARCH_CHARS, parseNumber, type TablePage } from '@automate/core';
import type { TableQuery } from '../../api/artifact-queries';
import { ds } from '../../design-system/tokens';
import { looksLikeFormula } from '../ingestion/sample-rows-table';

/** Where a file is shown: in place among others, or filling a page of its own. */
export type ViewerSize = 'card' | 'page';
/** What the person asked to see. */
type View = Omit<TableQuery, 'limit'>;

export interface TableViewerProps {
  /** The table's spoken name. */
  readonly label: string;
  /** Read one page. Keep it stable: a new one reads again. */
  readonly load: (query: TableQuery, signal: AbortSignal) => Promise<TablePage>;
  /** A note about the first stored sheet, hidden while another one shows. */
  readonly notice?: string | null;
  readonly pageSize?: number;
  readonly size?: ViewerSize;
  /** How to get at the whole file, as the start of a sentence. */
  readonly wholeFile?: string;
}

/** One cell of a file: a text node only, formula-looking cells marked. */
function Cell({ value }: { value: string }) {
  return looksLikeFormula(value) ? <span className={ds.formulaLike} title="Shown as text. It is not run as a formula.">{value}</span> : <>{value}</>;
}

interface Reading {
  readonly page?: TablePage;
  readonly error?: unknown;
  readonly loading: boolean;
  /** The sheets to choose from, kept from the first answer because later pages may leave them out. */
  readonly sheets: readonly string[];
}

/** Read the page a view asks for. An answer for an earlier view is dropped, and the last page stays up meanwhile. */
function useTablePage(load: TableViewerProps['load'], view: View, limit: number): Reading {
  const [reading, setReading] = useState<Reading>({ loading: true, sheets: [] });
  useEffect(() => {
    const abort = new AbortController();
    setReading(({ page, sheets }) => ({ ...(page ? { page } : {}), sheets, loading: true }));
    load({ ...view, limit }, abort.signal).then(
      // The sheets arrive with their page: a render later, the new control would reset a search being typed.
      (page) => { if (!abort.signal.aborted) setReading(({ sheets }) => ({ page, loading: false, sheets: sheets.length === 0 && page.sheet && page.otherSheets.length > 0 ? [page.sheet, ...page.otherSheets] : sheets })); },
      (error: unknown) => { if (!abort.signal.aborted) setReading(({ sheets }) => ({ error, loading: false, sheets })); },
    );
    return () => abort.abort();
  }, [load, view, limit]);
  return reading;
}

/** The search. It starts on Enter or a click, not while typing, because each one reads the file again. */
function SearchForm({ search, onSearch }: { search: string | undefined; onSearch: (search: string | undefined) => void }) {
  const [text, setText] = useState(search ?? '');
  const field = useRef<HTMLInputElement>(null);
  const submit = (event: FormEvent) => { event.preventDefault(); onSearch(text.trim() || undefined); };
  const clear = () => { setText(''); onSearch(undefined); field.current?.focus(); };
  return <form role="search" aria-label="Search this table" className={ds.tableSearch} onSubmit={submit}>
    <input ref={field} type="search" aria-label="Search this table" placeholder="Search this table" className={ds.fieldInput} value={text} maxLength={MAX_TABLE_SEARCH_CHARS} onChange={(event) => setText(event.target.value)} />
    <button type="submit" className={ds.btnPlain}>Search</button>
    {search === undefined ? null : <button type="button" className={ds.btnPlain} onClick={clear}>Clear</button>}
  </form>;
}

/** The view after a heading is chosen: ascending, then descending, then the file's own order. */
function nextSort(view: View, column: number): View {
  const { sort, direction, ...rest } = view;
  if (sort !== column) return { ...rest, offset: 0, sort: column, direction: 'asc' };
  return direction === 'asc' ? { ...rest, offset: 0, sort: column, direction: 'desc' } : { ...rest, offset: 0 };
}

/** Which columns hold only numbers on this page; those align right. */
function numericColumns(page: TablePage): readonly boolean[] {
  return page.columns.map((_, index) => {
    const filled = page.rows.map((row) => (row[index] ?? '').trim()).filter((cell) => cell !== '');
    return filled.length > 0 && filled.every((cell) => parseNumber(cell) !== null);
  });
}

/** One heading. Choosing it sorts by its column. */
function Heading({ name, numeric, sorted, onSort }: { name: string; numeric: boolean; sorted: 'asc' | 'desc' | undefined; onSort: () => void }) {
  const arrow = sorted === undefined ? '↕' : sorted === 'asc' ? '↑' : '↓';
  return <th scope="col" className={numeric ? ds.tableHeaderCellNumber : ds.tableHeaderCell} aria-sort={sorted === undefined ? 'none' : sorted === 'asc' ? 'ascending' : 'descending'}>
    <button type="button" className={ds.sortButton} onClick={onSort}><span><Cell value={name} /></span><span aria-hidden="true" className={sorted ? undefined : ds.textMuted}>{arrow}</span></button>
  </th>;
}

/** The rows, in a scroll area of their own that the keyboard can reach. */
function Grid({ page, view, label, size, loading, onView }: { page: TablePage; view: View; label: string; size: ViewerSize; loading: boolean; onView: (view: View) => void }) {
  const numeric = numericColumns(page);
  const area = useRef<HTMLDivElement>(null);
  // New rows start at the first one; the columns in view stay.
  useEffect(() => { if (area.current) area.current.scrollTop = 0; }, [page]);
  return <div ref={area} className={size === 'page' ? ds.tableScrollFull : ds.tableScroll} role="region" aria-label={`Table: ${label}`} aria-busy={loading} tabIndex={0}>
    <table className={ds.dataTable}>
      <thead className={ds.tableHead}><tr>{page.columns.map((column, index) => <Heading key={index} name={column} numeric={numeric[index]!} sorted={view.sort === index ? view.direction : undefined} onSort={() => onView(nextSort(view, index))} />)}</tr></thead>
      <tbody>{page.rows.map((row, rowIndex) => <tr key={page.offset + rowIndex}>{row.map((cell, index) => <td key={index} className={numeric[index] ? ds.tableCellNumber : ds.tableCell}><Cell value={cell} /></td>)}</tr>)}</tbody>
    </table>
  </div>;
}

/** What the page leaves out, in sentences. Only what is true of this page shows. */
function notes(page: TablePage, view: View, wholeFile: string): string[] {
  const first = page.scannedRows.toLocaleString('en-US');
  const capped = page.scannedRowsCapped;
  return [
    ...(view.search !== undefined && page.rows.length === 0 && page.offset === 0 ? [`No rows contain "${view.search}".`] : []),
    ...(capped && view.search !== undefined ? [`Only the first ${first} rows were searched. ${wholeFile} search the rest.`] : []),
    ...(capped && view.sort !== undefined ? [`Sorted using only the first ${first} rows. ${wholeFile} sort all of it.`] : []),
    ...(capped && view.search === undefined && view.sort === undefined ? [`Only the first ${first} rows are shown here. ${wholeFile} see the rest.`] : []),
    ...(page.datesSortedAsText ? ['Some dates in this column could be read two ways, so it is sorted as text.'] : []),
    ...(page.truncatedCellCount > 0 ? ['Long cells are cut at 200 characters here; the file has them in full.'] : []),
  ];
}

/** Previous, which rows these are, and Next. */
function Pager({ page, limit, loading, onOffset }: { page: TablePage; limit: number; loading: boolean; onOffset: (offset: number) => void }) {
  const rows = page.rows.length === 0 ? 'No rows here' : `Rows ${(page.offset + 1).toLocaleString('en-US')}–${(page.offset + page.rows.length).toLocaleString('en-US')}`;
  return <div className={ds.tablePager}>
    <button type="button" className={ds.btnPlainSmall} disabled={loading || page.offset === 0} onClick={() => onOffset(Math.max(0, page.offset - limit))}>Previous</button>
    <span>{rows}</span>
    <button type="button" className={ds.btnPlainSmall} disabled={loading || !page.hasMore} onClick={() => onOffset(page.offset + limit)}>Next</button>
  </div>;
}

/** Why a table did not show. */
function problem(error: unknown): string {
  if (error instanceof AutoMateError && error.code === ERROR_CODES.WORKBOOK_TOO_LARGE) return 'This file is too large to show here.';
  return error instanceof Error ? error.message : 'This table could not be shown.';
}

/** A CSV or a workbook as a table to page through, search, sort, and switch between sheets (UX-051, UX-052). */
export function TableViewer({ label, load, notice = null, pageSize = DEFAULT_TABLE_PAGE_ROWS, size = 'card', wholeFile = 'Download the file to' }: TableViewerProps): ReactNode {
  const [view, setView] = useState<View>({ offset: 0 });
  const { page, error, loading, sheets } = useTablePage(load, view, pageSize);
  const sheet = view.sheet ?? sheets[0];
  const search = (term: string | undefined) => setView(({ sheet, sort, direction }) => ({ offset: 0, ...(sheet === undefined ? {} : { sheet }), ...(sort === undefined ? {} : { sort, direction }), ...(term === undefined ? {} : { search: term }) }));
  // A file that cannot be read at all offers nothing to search.
  const unreadable = error !== undefined && view.offset === 0 && Object.keys(view).length === 1;
  if (!page && loading) return <p className={ds.statusMuted}>Loading the table…</p>;
  return <div className={ds.stackTight}>
    {notice && sheet === sheets[0] ? <p className={ds.formulaNotice}>{notice}</p> : null}
    {unreadable ? null : <div className={ds.tableControls}>
      <SearchForm key={sheet ?? ''} search={view.search} onSearch={search} />
      {sheets.length > 1 ? <label className={ds.tableSheet}><span className={ds.fieldLabel}>Sheet</span><select className={ds.fieldInput} value={sheet} onChange={(event) => setView({ offset: 0, sheet: event.target.value })}>{sheets.map((name) => <option key={name} value={name}>{name}</option>)}</select></label> : null}
    </div>}
    {error === undefined ? null : <p className={ds.statusDanger} role="alert">{problem(error)}</p>}
    {page ? <>
      <div role="status" className={ds.stackTight}>{loading ? null : notes(page, view, wholeFile).map((note) => <p key={note} className={ds.hint}>{note}</p>)}</div>
      <Grid page={page} view={view} label={label} size={size} loading={loading} onView={setView} />
      <Pager page={page} limit={pageSize} loading={loading} onOffset={(offset) => setView({ ...view, offset })} />
    </> : null}
  </div>;
}
