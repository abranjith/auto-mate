import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EVIDENCE_LIMIT_NOTE, EVIDENCE_NOT_RECORDED, EVIDENCE_NO_TABLES, EVIDENCE_UNAVAILABLE } from '@automate/core';
import { EmptyTableNotices, ResultEvidencePanel, type EvidenceState } from '../../../components/evidence/result-evidence-panel';
import { renderWithClient as render } from '../../support/fake-api';
import { HOSTILE, artifact, list } from '../artifacts/artifact-fixtures';
import { evidence, input, output, table } from './evidence-fixtures';

vi.mock('@tanstack/react-router', () => import('../../support/link-double'));

afterEach(cleanup);
const show = (state: EvidenceState, account: readonly string[] | null | 'loading' = null, files = [artifact()]) => render(<ResultEvidencePanel list={list(files)} evidence={state} account={account} />);
const row = () => within(screen.getByLabelText('What it produced')).getAllByRole('listitem')[0]!;

describe('ResultEvidencePanel', () => {
  it('puts the count, the difference, and the changed columns in the file\'s own row, and reads the figure as a sentence', () => {
    show(evidence());
    expect(row().textContent).toContain('10→8 rows');
    expect([...row().querySelectorAll('[aria-hidden="true"]')].map((part) => part.textContent)).toContain('10→8 rows');
    expect(within(row()).getByText('10 rows in your file, 8 rows in this one.')).toBeTruthy();
    expect(within(row()).getByText('2 fewer than your file.')).toBeTruthy();
    expect(row().textContent).toContain('Added column: days_waiting.');
    expect(screen.getByText(EVIDENCE_LIMIT_NOTE)).toBeTruthy();
    expect(screen.queryByText('What you gave it')).toBeNull();
  });

  it('lists several inputs above the files, with no arrow and no difference', () => {
    show(evidence({}, [output()], [input(), input({ label: 'b.xlsx', sheetName: 'Q1', isHidden: true, rowCount: 3 })]));
    const inputs = screen.getByLabelText('What you gave it');
    expect(within(inputs).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['sales.csv: 10 rows', 'b.xlsx, sheet “Q1” (hidden): 3 rows']);
    expect(inputs.compareDocumentPosition(row()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(row().textContent).not.toMatch(/→|fewer|more than/);
    expect(within(row()).getByText('This result has 8 rows.')).toBeTruthy();
  });

  it.each<[string, EvidenceState, string]>([
    ['loading', 'loading', 'Counting rows and columns…'],
    ['an older run', null, EVIDENCE_NOT_RECORDED],
    ['unavailable', evidence({ status: 'unavailable', reason: 'internal' }, [], []), EVIDENCE_UNAVAILABLE],
    ['no tables', evidence({}, [output({ state: 'not_a_table', tables: [] })]), EVIDENCE_NO_TABLES],
  ])('says so when %s, and keeps the file', (_name, state, sentence) => {
    show(state);
    expect(screen.getByRole('status').textContent).toBe(sentence);
    expect(within(row()).getByRole('link', { name: /^Download:/ })).toBeTruthy();
    expect(row().textContent).not.toMatch(/\d rows/);
  });

  it('shows what was measured and why it stopped', () => {
    show(evidence({ status: 'partial', reason: 'time_limit' }, [output({ tables: [table({ rowCountExact: false })] }), output({ artifactId: 2, state: 'not_reached', tables: [] })]), null, [artifact(), artifact({ id: 2, title: 'Later' })]);
    expect(row().textContent).toContain('10→at least 8 rows');
    expect(row().textContent).not.toContain('fewer');
    expect(screen.getByText('Auto-Mate stopped counting before it reached this file.')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toMatch(/^Counting took too long/);
  });

  it('names each sheet of a workbook, and not the only one', () => {
    show(evidence({}, [output({ tables: [table({ sheetName: 'North' }), table({ sheetName: 'South' })] })]));
    expect(screen.getByText('Sheet “South”')).toBeTruthy();
    cleanup();
    show(evidence({}, [output({ tables: [table({ sheetName: 'Only' })] })]));
    expect(screen.queryByText(/Only/)).toBeNull();
  });

  it('shows ten column names, then all of them, and says how many were not kept', async () => {
    const names = Array.from({ length: 50 }, (_, index) => `col${index + 1}`);
    show(evidence({}, [output({ tables: [table({ columns: { added: { count: 53, names }, removed: null } })] })]));
    expect(row().textContent).toContain('Added 53 columns:');
    expect(row().textContent).toContain('col10…');
    expect(row().textContent).not.toContain('col11');
    await userEvent.click(screen.getByRole('button', { name: 'Show all column names' }));
    expect(row().textContent).toContain('col50, and 3 more.');
    expect(screen.getByRole('button', { name: 'Show fewer column names' }).getAttribute('aria-expanded')).toBe('true');
  });

  it.each<[string, readonly string[] | null, string[], boolean]>([
    ['sentences', ['Left out 2 rows.', 'Changed 1 word.'], ['Left out 2 rows.', 'Changed 1 word.'], true],
    ['an empty list', [], ['The script says it dropped and changed nothing.'], true],
    ['nothing', null, ['The script did not say.'], false],
  ])('shows the script\'s account under its own heading when it gave %s', (_name, account, sentences, unchecked) => {
    show(evidence(), account);
    const region = screen.getByRole('region', { name: 'What the script says it did' });
    for (const sentence of sentences) expect(within(region).getByText(sentence)).toBeTruthy();
    expect(within(region).queryByText('Auto-Mate has not checked this.') !== null).toBe(unchecked);
  });

  it('keeps names and notes that look like markup or formulas as plain text', () => {
    const { container } = show(evidence({}, [output({ filename: HOSTILE[0], tables: [table({ sheetName: HOSTILE[1], columns: { added: { count: HOSTILE.length, names: [...HOSTILE] }, removed: null } }), table()] })], [input({ label: HOSTILE[0] }), input()]), HOSTILE);
    for (const payload of HOSTILE) expect(container.textContent).toContain(payload);
    expect(container.querySelector('script, img, iframe, a[href^="javascript:"]')).toBeNull();
  });
});

describe('EmptyTableNotices', () => {
  it('names each empty table and says it can be right; nothing otherwise', () => {
    render(<EmptyTableNotices evidence={evidence({}, [output({ filename: 'waiting.csv', tables: [table({ rowCount: 0 })] }), output()])} />);
    expect(document.body.textContent).toBe('waiting.csv has no rows. It has column headings but nothing under them. That can be right, if nothing matched what you asked for.');
    cleanup();
    for (const state of [evidence(), null, 'loading'] as const) { const { container } = render(<EmptyTableNotices evidence={state} />); expect(container.textContent).toBe(''); }
  });
});
