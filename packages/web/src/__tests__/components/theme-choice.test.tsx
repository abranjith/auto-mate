import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeChoice } from '../../components/theme-choice';
import { applyTheme, savedTheme } from '../../design-system/theme';

const option = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name });
const shown = () => document.documentElement.dataset.theme;
beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete document.documentElement.dataset.theme; });

it('applies a choice at once and keeps it for the next visit', async () => {
  const view = render(<ThemeChoice />);
  expect(option('Match this computer').checked).toBe(true);
  await userEvent.click(option('Dark'));
  expect(shown()).toBe('dark');
  view.unmount();
  delete document.documentElement.dataset.theme;
  applyTheme(savedTheme());
  expect(shown()).toBe('dark');
  render(<ThemeChoice />);
  expect(option('Dark').checked).toBe(true);
});

it('leaves the theme to the style sheet, which follows the computer, when matching it', async () => {
  localStorage.setItem('automate-theme', 'light');
  render(<ThemeChoice />);
  await userEvent.click(option('Match this computer'));
  expect(shown()).toBeUndefined();
  expect(localStorage.getItem('automate-theme')).toBeNull();
  const themeCss = readFileSync(`${import.meta.dirname}/../../design-system/theme.css`, 'utf8');
  expect(themeCss).toMatch(/@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-theme=.light.\]\)/);
});

it('ignores an unknown stored value', () => {
  localStorage.setItem('automate-theme', 'purple');
  expect(savedTheme()).toBe('system');
});

it('still changes the theme when storage is blocked', async () => {
  const blocked = () => { throw new Error('blocked'); };
  vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
  render(<ThemeChoice />);
  await userEvent.click(option('Dark'));
  expect(shown()).toBe('dark');
  await userEvent.click(option('Match this computer'));
  expect(shown()).toBeUndefined();
});
