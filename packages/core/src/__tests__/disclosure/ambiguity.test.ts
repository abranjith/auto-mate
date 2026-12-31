import { describe, expect, it } from 'vitest';
import { classifyFindings, describeDefaultValue } from '../../disclosure/ambiguity';
import type { TableProfile } from '../../contracts/upload-api';

const profile = (sheetIndex: number, notes: TableProfile['notes']): TableProfile => ({
  sheetName: null,
  sheetIndex,
  isHidden: false,
  rowCount: 10,
  rowCountExact: true,
  columnCount: 1,
  hasHeader: true,
  headerRowIndex: 0,
  delimiter: ',',
  dialect: { quoteChar: '"', lineEnding: '\n', hasBom: false, confidence: { quoteChar: 1, lineEnding: 1, delimiter: 1, header: 1 } },
  raggedRowCount: 0,
  blankRowCount: 0,
  mergedCellCount: 0,
  formulaCellCount: 0,
  sampleRows: [],
  notes,
  columns: [{ position: 0, name: 'date', originalName: null, inferredType: 'date', typeConfidence: 0.5, isMixedType: false, nullCount: 0, blankCount: 0, valueCount: 10, distinctCount: 2, isHighCardinality: false, stats: null, topValues: null }],
});

describe('ambiguity classification', () => {
  it('honors the configured cap and demotes the remainder deterministically', () => {
    const findings = classifyFindings([profile(0, [
      { code: 'ragged_rows', count: 1 },
      { code: 'ambiguous_date_format', column: 'date', formats: ['DD/MM', 'MM/DD'] },
    ])], { maxDecisions: 1 });
    expect(findings.required).toHaveLength(1);
    expect(findings.required[0]?.impact).toBe('data_loss');
    expect(findings.demoted).toEqual([expect.objectContaining({ findingKey: '0:date:ambiguous_date_format', impact: 'meaning', proposedDefault: 'DD/MM', rationale: expect.any(String) })]);
    expect(findings.defaults.filter(({ demoted }) => demoted).map(({ findingKey }) => findingKey)).toEqual(findings.demoted.map(({ findingKey }) => findingKey));
  });

  it.each([
    [{ value: ',' }, ','],
    [{ value: '\t' }, 'Tab'],
    [{ value: 'header', options: [{ value: 'header', label: 'Row 1 is a header' }] }, 'Row 1 is a header'],
    [{ value: 'gone', options: [{ value: 'header', label: 'Row 1 is a header' }] }, 'gone'],
  ])('reads the default %j as %s', (item, expected) => {
    expect(describeDefaultValue(item)).toBe(expected);
  });

  it('does not mistake separate single-sheet files for one multi-sheet workbook', () => {
    const findings = classifyFindings([profile(0, []), profile(0, [])]);
    expect(findings.required.some(({ findingKey }) => findingKey.endsWith('multiple_sheets'))).toBe(false);
  });

  const typed = (inferredType: 'string' | 'empty' | 'date', overrides: Partial<TableProfile> = {}, notes: TableProfile['notes'] = [{ code: 'header_inferred' }]): TableProfile => {
    const base = profile(0, notes);
    return { ...base, columns: [{ ...base.columns[0]!, inferredType }], ...overrides };
  };

  it.each(['string', 'empty'] as const)('asks about an inferred header above only %s columns, proposing headings', (type) => {
    const { required, defaults } = classifyFindings([typed(type, { headerRowIndex: 3 })]);
    expect(required).toEqual([expect.objectContaining({ findingKey: '0:0:no_header_detected', proposedDefault: 'header', question: 'Does row 4 contain data or column headings?', options: [{ value: 'data', label: 'Row 4 is data' }, { value: 'header', label: 'Row 4 is a header' }] })]);
    expect(defaults.some(({ findingKey }) => findingKey.endsWith('header_inferred'))).toBe(false);
  });

  it('applies an inferred header above a typed column without asking, and lets it be changed', () => {
    const { required, defaults } = classifyFindings([typed('date', { headerRowIndex: 2 })]);
    expect(required).toEqual([]);
    expect(defaults).toContainEqual({ findingKey: '0:0:header_inferred', label: 'Used row 3 as column headings', value: 'header', options: [{ value: 'data', label: 'Row 3 is data' }, { value: 'header', label: 'Row 3 is a header' }], demoted: false });
  });

  it('keeps proposing data for a table with no header, naming the first row after any skipped ones', () => {
    const headerless = { hasHeader: false, headerRowIndex: null };
    expect(classifyFindings([typed('string', headerless, [{ code: 'no_header_detected' }])]).required[0]).toMatchObject({ findingKey: '0:0:no_header_detected', proposedDefault: 'data', question: 'Does row 1 contain data or column headings?' });
    expect(classifyFindings([typed('string', headerless, [{ code: 'no_header_detected' }, { code: 'leading_blank_rows_skipped', count: 2 }])]).required[0]!.question).toBe('Does row 3 contain data or column headings?');
  });

  it('keeps the three-question cap when an inferred header is one of the questions', () => {
    const { required, defaults } = classifyFindings([typed('string', {}, [{ code: 'header_inferred' }, { code: 'ragged_rows', count: 1 }, { code: 'merged_cells', count: 1 }, { code: 'ambiguous_date_format', column: 'date', formats: ['DD/MM', 'MM/DD'] }])]);
    expect(required).toHaveLength(3);
    expect(defaults.filter(({ demoted }) => demoted)).toHaveLength(1);
  });

  it('reports decimal commas as a notice and never as a question', () => {
    const note = (formats: string[]) => [{ code: 'decimal_comma_numbers' as const, column: 'date', count: 4, formats }];
    const one = classifyFindings([typed('string', {}, note(['decimal']))]);
    expect(one.required).toEqual([]);
    expect(one.notices).toEqual([{ findingKey: '0:date:decimal_comma_numbers', text: 'Numbers in date are written with a comma, as in 3,50. They are kept as text until converted.' }]);
    expect(classifyFindings([typed('string', {}, note(['decimal', 'thousands']))]).notices[0]!.text).toMatch(/A value such as 1,234 could mean 1234 or 1\.234\.$/);
  });

  it('still reports the row cap once', () => {
    expect(classifyFindings([typed('date', { rowCountExact: false }, [{ code: 'row_cap_reached', limit: 5 }])]).notices).toEqual([{ findingKey: '0:0:row_cap_reached', text: 'Statistics cover only the profiled portion of this table.' }]);
  });
});
