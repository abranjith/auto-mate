import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PILOT_RULES, UNRESTRICTED_RUN_NOTICE } from '@automate/core';
import { FirstUseNotice, UnrestrictedRunNotice } from '../../../components/safeguards/unrestricted-run-notice';

const strict = { reactStrictMode: true };
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });

describe('FirstUseNotice', () => {
  it('shows the notice and every pilot rule word for word on a first visit', () => {
    render(<FirstUseNotice />, strict);
    expect(screen.getByRole('region', { name: 'Before your first task' })).toBeTruthy();
    expect(screen.getByText(UNRESTRICTED_RUN_NOTICE)).toBeTruthy();
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([...PILOT_RULES]);
    expect(screen.getByRole('heading', { level: 3, name: 'While you try this version' })).toBeTruthy();
  });

  it('hides after Got it, and stays hidden on the next visit', async () => {
    const view = render(<FirstUseNotice />, strict);
    await userEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(screen.queryByRole('region')).toBeNull();
    view.unmount();
    render(<FirstUseNotice />, strict);
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('can be dismissed with the keyboard alone', async () => {
    render(<FirstUseNotice />, strict);
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Got it' }));
    await userEvent.keyboard('{Enter}');
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('still shows and hides when browser storage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    render(<FirstUseNotice />, strict);
    await userEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(screen.queryByRole('region')).toBeNull();
  });
});

describe('UnrestrictedRunNotice', () => {
  it('has no way to dismiss it, and ignores an earlier Got it', () => {
    localStorage.setItem('automate.unrestrictedRunNoticeSeen', '1');
    render(<UnrestrictedRunNotice />, strict);
    expect(screen.getByText(UNRESTRICTED_RUN_NOTICE)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
