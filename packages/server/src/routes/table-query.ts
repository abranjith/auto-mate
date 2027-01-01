// The query of both table routes, an output's rows and an attached file's (FEAT-124).
import { Value } from '@sinclair/typebox/value';
import { DEFAULT_TABLE_PAGE_ROWS, TablePageQuerySchema, ValidationError, type TablePageQuery } from '@automate/core';
import type { Request } from 'express';
import type { TableView } from '../artifacts/artifact-reader';

/** One page of a table, as a route passes it on. */
export interface TableRequest {
  readonly offset: number;
  readonly limit: number;
  readonly view: TableView;
}

/** Sent as text and read as numbers. Everything else stays text, so a search for `2024` is a search for that text. */
const NUMERIC: ReadonlySet<string> = new Set(['offset', 'limit', 'sort']);
const VIEW_FIELDS = ['sheet', 'search', 'sort', 'direction'] as const;

/** Say what is wrong without repeating what was sent: a sheet name or a search can be the person's data. */
function refusal(numeric: Readonly<Record<string, unknown>>, maxRows: number): ValidationError {
  const pageOnly = Object.fromEntries(Object.entries(numeric).filter(([key]) => !(VIEW_FIELDS as readonly string[]).includes(key)));
  return new ValidationError(Value.Check(TablePageQuerySchema, pageOnly)
    ? 'The table could not be shown that way. A search needs 1 to 200 characters, a sheet is chosen by its name, and sorting needs a column position from 0 with asc or desc.'
    : `offset must be a whole number of rows from 0, and limit a whole number from 1 to ${maxRows}.`);
}

/**
 * Validate a table route's query, after numeric conversion, against the schema and the configured ceiling.
 * @param request The request.
 * @param maxRows The largest page a client may ask for.
 * @throws ValidationError, which never repeats a value from the query.
 */
export function parseTableQuery(request: Request, maxRows: number): TableRequest {
  const numeric: Record<string, unknown> = Object.fromEntries(Object.entries(request.query).map(([key, value]) => [key, NUMERIC.has(key) && typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value]));
  if (!Value.Check(TablePageQuerySchema, numeric)) throw refusal(numeric, maxRows);
  const query: TablePageQuery = numeric;
  if (query.direction !== undefined && query.sort === undefined) throw refusal(numeric, maxRows);
  const limit = query.limit ?? Math.min(DEFAULT_TABLE_PAGE_ROWS, maxRows);
  if (limit > maxRows) throw new ValidationError(`limit may be at most ${maxRows} rows.`);
  const { sheet, search, sort, direction } = query;
  return { offset: query.offset ?? 0, limit, view: { ...(sheet === undefined ? {} : { sheet }), ...(search === undefined ? {} : { search }), ...(sort === undefined ? {} : { sort }), ...(direction === undefined ? {} : { direction }) } };
}
