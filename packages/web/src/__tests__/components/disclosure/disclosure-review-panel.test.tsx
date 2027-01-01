import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DisclosurePreviewResponse } from '@automate/core';
import type { ProviderReadiness } from '@automate/core';
import { DisclosureReviewPanel } from '../../../components/disclosure/disclosure-review-panel';

const readiness = vi.hoisted(() => ({ value: undefined as ProviderReadiness | undefined }));
vi.mock('../../../api/connection-queries', async (original) => ({ ...await original<typeof import('../../../api/connection-queries')>(), useReadiness: () => ({ data: readiness.value }) }));
vi.mock('@tanstack/react-router', () => ({ Link: ({ to, children }: { to: string; children: string }) => <a href={to}>{children}</a> }));
afterEach(() => { cleanup(); readiness.value = undefined; });
const text = '<script>alert(1)</script> | onerror=alert(1) | =HYPERLINK("x")';
const preview: DisclosurePreviewResponse = { uploadIds: [1], text, digest: 'a'.repeat(64), byteSize: 72, provider: 'anthropic', model: 'claude-sonnet-5', truncations: ['drop_top_values'], required: [{ findingKey: '1:c:date', impact: 'meaning', question: 'Day first?', rationale: 'The meaning changes.', options: [{ value: 'DD/MM', label: 'Day first' }, { value: 'MM/DD', label: 'Month first' }], proposedDefault: 'DD/MM' }], defaults: [], notices: [], hasCoordinates: false };

describe('DisclosureReviewPanel', () => {
  it('renders literal bytes and requires every choice without preselecting', async () => {
    const user = userEvent.setup(); const approve = vi.fn();
    const { container } = render(<DisclosureReviewPanel preview={preview} pending={false} onApprove={approve} onRefresh={vi.fn()} onCancel={vi.fn()} />);
    await user.click(screen.getByText(/show exactly/i));
    expect(screen.getByText(text).textContent).toBe(text);
    expect(container.querySelector('script')).toBeNull();
    const start = screen.getByRole('button', { name: /approve and start/i }) as HTMLButtonElement;
    expect(start.disabled).toBe(true);
    expect((screen.getByRole('radio', { name: 'Day first' }) as HTMLInputElement).checked).toBe(false);
    await user.click(screen.getByRole('radio', { name: 'Day first' }));
    expect(start.disabled).toBe(false);
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
    await user.click(start);
    expect(approve).toHaveBeenCalledWith(expect.objectContaining({ diagnostics: true, decisions: [{ findingKey: '1:c:date', choice: 'DD/MM' }] }));
    expect(screen.getByText(/drop_top_values was omitted/)).toBeTruthy();
  });

  it('shows notices as text under their own heading, and no heading when there are none', () => {
    const show = (notices: DisclosurePreviewResponse['notices']) => render(<DisclosureReviewPanel preview={{ ...preview, notices }} pending={false} onApprove={vi.fn()} onRefresh={vi.fn()} onCancel={vi.fn()} />);
    const { container } = show([{ findingKey: '0:a:decimal_comma_numbers', text: 'Numbers in <b>a</b> are written with a comma, as in 3,50.' }, { findingKey: '0:0:row_cap_reached', text: 'Statistics cover only the profiled portion of this table.' }]);
    expect(screen.getByRole('heading', { name: 'Things to know' })).toBeTruthy();
    expect(screen.getByText('Numbers in <b>a</b> are written with a comma, as in 3,50.')).toBeTruthy();
    expect(screen.getByText('Statistics cover only the profiled portion of this table.')).toBeTruthy();
    expect(container.querySelector('b')).toBeNull();
    cleanup();
    show([]);
    expect(screen.queryByRole('heading', { name: 'Things to know' })).toBeNull();
  });

  it('says what a requested map cannot show, above the other notices, and never blocks the start', () => {
    const show = (request: string | undefined, hasCoordinates: boolean) => { cleanup(); render(<DisclosureReviewPanel preview={{ ...preview, required: [], hasCoordinates, notices: [{ findingKey: '0:0:row_cap_reached', text: 'Statistics cover only the profiled portion of this table.' }] }} {...(request === undefined ? {} : { request })} pending={false} onApprove={vi.fn()} onRefresh={vi.fn()} onCancel={vi.fn()} />); return screen.getAllByRole('listitem').map((item) => item.textContent); };
    expect(show('Show them on a map', true)).toEqual(['Your map will show outlines such as coastlines and borders, not streets.', 'Statistics cover only the profiled portion of this table.']);
    expect(show('Show them on a map', false)[0]).toMatch(/^You asked for a map, but Auto-Mate did not find latitude and longitude columns/);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Approve and start' }).disabled).toBe(false);
    expect(show('Total the sales', false)).toHaveLength(1);
    expect(show(undefined, false)).toHaveLength(1);
  });

  it('cannot be approved without an AI service, and says why', () => {
    readiness.value = { status: 'unconfigured', problem: null, checkedAt: null };
    render(<DisclosureReviewPanel preview={{ ...preview, required: [] }} pending={false} onApprove={vi.fn()} onRefresh={vi.fn()} onCancel={vi.fn()} />);
    const start = screen.getByRole<HTMLButtonElement>('button', { name: 'Approve and start' });
    expect(start.disabled).toBe(true);
    expect(document.getElementById(start.getAttribute('aria-describedby')!)?.textContent).toContain('No AI service is connected.');
    expect(screen.getByRole('link', { name: 'Connect an AI service' }).getAttribute('href')).toBe('/setup');
  });

  const optional = { findingKey: '0:e:ambiguous_date_format', label: 'How should dates in e be interpreted?', value: 'DD/MM', options: [{ value: 'DD/MM', label: 'DD/MM' }, { value: 'MM/DD', label: 'MM/DD' }], demoted: true };

  it('sends a changed optional choice as a decision, and leaves an unchanged one to its default', async () => {
    const user = userEvent.setup(); const approve = vi.fn(); const onDecisionsChange = vi.fn();
    render(<DisclosureReviewPanel preview={{ ...preview, required: [], defaults: [optional] }} pending={false} onApprove={approve} onDecisionsChange={onDecisionsChange} onRefresh={vi.fn()} onCancel={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: /approve and start/i }));
    expect(approve).toHaveBeenLastCalledWith({ diagnostics: true, decisions: [] });
    await user.selectOptions(screen.getByRole('combobox', { name: /dates in e/ }), 'MM/DD');
    expect(onDecisionsChange).toHaveBeenCalledWith({ [optional.findingKey]: 'MM/DD' });
    await user.click(screen.getByRole('button', { name: /approve and start/i }));
    expect(approve).toHaveBeenLastCalledWith({ diagnostics: true, decisions: [{ findingKey: optional.findingKey, choice: 'MM/DD' }] });
  });

  it('shows detected facts as text that cannot be edited', () => {
    render(<DisclosureReviewPanel preview={{ ...preview, required: [], defaults: [
      { findingKey: '0:0:delimiter', label: 'Detected delimiter', value: '\t', demoted: false },
      { findingKey: '0:0:header_inferred', label: 'Used row 1 as column headings', value: 'header', options: [{ value: 'data', label: 'Row 1 is data' }, { value: 'header', label: 'Row 1 is a header' }], demoted: false },
    ] }} pending={false} onApprove={vi.fn()} onRefresh={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByText('Detected delimiter: Tab')).toBeTruthy();
    expect(screen.getByText('Used row 1 as column headings: Row 1 is a header')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});
