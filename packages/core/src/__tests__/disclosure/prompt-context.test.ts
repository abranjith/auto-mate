import { describe, expect, it } from 'vitest';
import { assemblePromptContext, renderDisclosureText } from '../../disclosure/index';
import type { DisclosurePayload } from '../../contracts/upload-api';

const payload: DisclosurePayload = { version: 1, file: { name: 'sales.csv', format: 'csv', byteSize: 12, sha256: 'a'.repeat(64), encoding: 'utf-8' }, tables: [{ sheetName: null, sheetIndex: 0, isHidden: false, rowCount: 1, rowCountExact: true, columnCount: 1, hasHeader: true, delimiter: ',', columns: [{ position: 0, name: 'amount', originalName: null, inferredType: 'integer', typeConfidence: 1, isMixedType: false, nullCount: 0, blankCount: 0, distinctCount: 1, isHighCardinality: false, stats: null, topValues: null }], omittedColumnCount: 0, sampleRows: [['a\nb\t|']], notes: [] }], truncations: [] };

describe('disclosure rendering and prompt context', () => {
  it('renders deterministically without allowing cells to break the table', () => {
    const text = renderDisclosureText([payload]);
    expect(renderDisclosureText([payload])).toBe(text);
    expect(text).toContain('a\\nb\\t\\|');
    expect(text).toContain('Omissions: none.');
  });

  it("shows a heading's exact text only when it differs from the column name", () => {
    expect(renderDisclosureText([payload])).not.toContain('heading in file');
    const table = payload.tables[0]!;
    const spaced = { ...payload, tables: [{ ...table, columns: [{ ...table.columns[0]!, originalName: '\tamount' }] }] };
    expect(renderDisclosureText([spaced])).toContain('Column 1: amount | heading in file="\\tamount" | type=integer');
  });

  it('adds the readings of a decimal-comma column and leaves every other note as it was', () => {
    const table = payload.tables[0]!;
    const render = (notes: typeof table.notes) => renderDisclosureText([{ ...payload, tables: [{ ...table, notes }] }]);
    expect(render([{ code: 'decimal_comma_numbers', column: 'amount', count: 4, formats: ['decimal'] }])).toContain('\n- decimal_comma_numbers (amount): 4 readings=decimal\n');
    expect(render([{ code: 'decimal_comma_numbers', column: 'amount', count: 4, formats: ['decimal', 'thousands'] }])).toContain(': 4 readings=decimal|thousands\n');
    const existing = render([{ code: 'ambiguous_date_format', column: 'day', formats: ['DD/MM/YYYY', 'MM/DD/YYYY'] }, { code: 'encoding_guessed', formats: ['windows-1252'] }, { code: 'ragged_rows', count: 2 }, { code: 'header_inferred' }]);
    expect(existing).toContain('Notes:\n- ambiguous_date_format (day)\n- encoding_guessed\n- ragged_rows: 2\n- header_inferred\nOmissions');
    expect(existing).not.toContain('readings');
  });

  it('assembles sources in a fixed provenance order', () => {
    const result = assemblePromptContext({ userPrompt: 'sum', disclosure: { text: 'approved', consentId: 1 }, diagnostics: { text: 'filtered', consentId: 1 }, appText: ['choice'] });
    expect(result.sources).toEqual(['user_prompt', 'approved_disclosure', 'filtered_diagnostics', 'application_text']);
    expect(result.text.indexOf('sum')).toBeLessThan(result.text.indexOf('approved'));
    expect(result.text.indexOf('approved')).toBeLessThan(result.text.indexOf('filtered'));
  });

  it('puts the file of the app being changed before the application text, and names it', () => {
    const result = assemblePromptContext({ userPrompt: 'bigger', appSource: { html: '<!doctype html>' }, appText: ['rules'] });
    expect(result).toEqual({ text: '[USER REQUEST]\nbigger\n\n[CURRENT APP FILE]\n<!doctype html>\n\n[APPLICATION CONTEXT]\nrules', sources: ['user_prompt', 'app_source', 'application_text'] });
    expect(assemblePromptContext({ userPrompt: 'bigger', appText: ['rules'] })).toEqual({ text: '[USER REQUEST]\nbigger\n\n[APPLICATION CONTEXT]\nrules', sources: ['user_prompt', 'application_text'] });
  });

  it('rejects an authorization-free disclosure source', () => {
    expect(() => assemblePromptContext({ userPrompt: 'x', disclosure: { text: 'secret', consentId: Number.NaN } })).toThrow(/consent id/i);
  });
});
