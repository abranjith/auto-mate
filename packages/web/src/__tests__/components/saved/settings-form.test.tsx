// FEAT-121 TASK-005: changing the settings of one run.
import { StrictMode, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DeclaredSetting } from '@automate/core';
import { SettingsForm } from '../../../components/saved/settings-form';
import { carryOver, readDraft, type SettingsDraft } from '../../../components/saved/settings-draft';

afterEach(cleanup);
const HOSTILE = '<img src=x onerror=alert(1)>';
const months: DeclaredSetting = { name: 'months', label: 'Older than', help: 'Counted from the run date.', kind: 'number', default: 6, min: 1, max: 60, integer: true, unit: 'months' };
const rate: DeclaredSetting = { name: 'rate', label: 'Rate', kind: 'number', default: 0.5, min: -1, max: 2, integer: false };
const region: DeclaredSetting = { name: 'region', label: 'Region', kind: 'choice', default: 'all', options: [{ value: 'all', label: 'Every region' }, { value: 'n', label: HOSTILE }] };
const totals: DeclaredSetting = { name: 'totals', label: 'Add a total row', kind: 'yes_no', default: true };
const ALL = [months, rate, region, totals];

/** The form with its state, as the run page holds it. */
function mount(settings: readonly DeclaredSetting[] = ALL) {
  const seen = vi.fn<(reading: ReturnType<typeof readDraft>) => void>();
  function Page() {
    const [draft, setDraft] = useState<SettingsDraft>({});
    const reading = readDraft(settings, draft); seen(reading);
    return <SettingsForm settings={settings} draft={draft} problems={reading.problems} onChange={setDraft} />;
  }
  const view = render(<StrictMode><Page /></StrictMode>);
  return { view, values: () => seen.mock.lastCall![0].values };
}
const box = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name });
const description = (element: HTMLElement) => element.getAttribute('aria-describedby')!.split(' ').map((id) => document.getElementById(id)!.textContent).join(' ');

describe('SettingsForm', () => {
  it('starts at the usual values, says what each field allows, and shows labels and options as text', () => {
    const { view, values } = mount();
    expect(values()).toEqual({ months: 6, rate: 0.5, region: 'all', totals: true });
    expect(box('Older than').value).toBe('6');
    expect(description(box('Older than'))).toBe('Counted from the run date. Usually 6 months. Any whole number from 1 to 60.');
    expect(description(box('Rate'))).toBe('Usually 0.5. Any number from -1 to 2.');
    expect(box('Rate').inputMode).toBe('text');
    expect(box('Older than').inputMode).toBe('numeric');
    expect(screen.getByRole('option', { name: HOSTILE })).toBeTruthy();
    expect(view.container.querySelector('img')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use the usual values' })).toBeNull();
  });

  it('reads every kind, marks what changed, and goes back to the usual values', async () => {
    const user = userEvent.setup(); const { values } = mount();
    await user.clear(box('Older than')); await user.type(box('Older than'), ' 12 ');
    await user.clear(box('Rate')); await user.type(box('Rate'), '-0,25');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Region' }), 'n');
    await user.click(screen.getByRole('checkbox', { name: 'Add a total row' }));
    expect(values()).toEqual({ months: 12, rate: -0.25, region: 'n', totals: false });
    expect(description(box('Older than'))).toContain('Changed. Usually 6 months.');
    expect(description(screen.getByRole('checkbox'))).toBe('Changed. Usually Yes.');
    await user.click(screen.getByRole('button', { name: 'Use the usual values' }));
    expect(values()).toEqual({ months: 6, rate: 0.5, region: 'all', totals: true });
    expect(box('Older than').value).toBe('6');
    expect(screen.queryByText(/Changed\./)).toBeNull();
  });

  it.each(['', '0', '61', '6.5', 'six', '1,500', '1e1', '--3', 'Infinity'])('explains %j beside the field and has no values to send', async (text) => {
    const user = userEvent.setup(); const { values } = mount([months, totals]);
    await user.clear(box('Older than')); if (text) await user.type(box('Older than'), text);
    expect(values()).toBeNull();
    const problem = screen.getByRole('alert');
    expect(problem.textContent).toBe('Older than must be a whole number from 1 to 60.');
    expect(box('Older than').getAttribute('aria-invalid')).toBe('true');
    expect(box('Older than').getAttribute('aria-describedby')!.split(' ')[0]).toBe(problem.id);
    await user.clear(box('Older than')); await user.type(box('Older than'), '60');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(values()).toEqual({ months: 60, totals: true });
  });
});

describe('carryOver', () => {
  it('keeps what a newer revision still allows, and says when something went back', () => {
    expect(carryOver([months, totals], { months: '12', totals: false })).toEqual({ draft: { months: '12', totals: false }, reset: false });
    expect(carryOver([{ ...months, max: 10 }, totals], { months: '12', totals: false })).toEqual({ draft: { totals: false }, reset: true });
    expect(carryOver([totals], { months: '12' })).toEqual({ draft: {}, reset: true });
    expect(carryOver([{ ...totals, name: 'months' }], { months: '12' })).toEqual({ draft: {}, reset: true });
    expect(carryOver([], {})).toEqual({ draft: {}, reset: false });
  });
});
