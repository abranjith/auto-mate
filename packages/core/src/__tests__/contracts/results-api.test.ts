import { expect, it } from 'vitest';
import { Value } from '@sinclair/typebox/value';
import { ResultsQuerySchema } from '../../contracts/results-api';

it.each([
  {}, { cursor: '21', limit: '50', q: 'sales', type: 'tables', from: '0', before: '999999999999' }, { q: '' }, { favorites: 'true' }, { q: 'x'.repeat(200) },
])('accepts the query %o', (query) => expect(Value.Check(ResultsQuerySchema, query)).toBe(true));

it.each([
  { limit: '51' }, { limit: '0' }, { cursor: '0' }, { cursor: 'x' }, { type: 'csv' }, { type: '' }, { from: '-1' }, { from: '2026-12-01' }, { from: '1.5' }, { before: '' }, { before: '1000000000000' },
  { q: 'x'.repeat(201) }, { page: '1' }, { favorites: '1' }, { favorites: 'false' }, { favorites: true }, { type: ['tables', 'text'] }, { q: ['a'] },
])('refuses the query %o', (query) => expect(Value.Check(ResultsQuerySchema, query)).toBe(false));
