import { describe, expect, it } from 'vitest';
import type { ProfileNote } from '../../contracts/upload-api';
import { findProfiledColumn } from '../../ingestion/profiled-column';
import { column, table } from './profile-fixtures';

const INFERRED: ProfileNote[] = [{ code: 'header_inferred' }];
const named = (...names: string[]) => names.map((name, position) => column({ name, position, inferredType: 'string' }));
const headerless = (sampleRows: string[][]) => table({ hasHeader: false, headerRowIndex: null, notes: [{ code: 'no_header_detected' }], columns: named('column_1', 'column_2', 'column_3'), sampleRows });

describe('findProfiledColumn', () => {
  it('finds the exact name first, even when another column sits at that position', () => {
    const source = table({ notes: INFERRED, columns: named('city', 'column_1') });
    expect(findProfiledColumn(source, 'column_1')!.position).toBe(1);
  });

  it('finds column_N by position only when the header was inferred', () => {
    const columns = named('name', 'city', 'email');
    expect(findProfiledColumn(table({ notes: INFERRED, columns }), 'column_2')!.name).toBe('city');
    expect(findProfiledColumn(table({ columns }), 'column_2')).toBeUndefined();
  });

  it.each(['column_9', 'column_0', 'column_', 'column_02', 'column_2_2', 'Column_2'])('does not find %s in a three-column table', (name) => {
    expect(findProfiledColumn(table({ notes: INFERRED, columns: named('name', 'city', 'email') }), name)).toBeUndefined();
  });

  it('uses positions, not array order', () => {
    expect(findProfiledColumn(table({ notes: INFERRED, columns: named('name', 'city').reverse() }), 'column_1')!.name).toBe('name');
  });

  it('reads the first sample row as headings when the table has no header', () => {
    const source = headerless([['name', ' city ', 'name'], ['Ada', 'Paris', 'x']]);
    expect(findProfiledColumn(source, 'city')!.name).toBe('column_2');
    expect(findProfiledColumn(source, 'name_2')!.name).toBe('column_3');
    expect(findProfiledColumn(source, 'Ada')).toBeUndefined();
  });

  it('does not read sample rows as headings when a header exists or there are none', () => {
    expect(findProfiledColumn(table({ columns: named('a', 'b'), sampleRows: [['name', 'city']] }), 'city')).toBeUndefined();
    expect(findProfiledColumn(headerless([]), 'city')).toBeUndefined();
  });
});
