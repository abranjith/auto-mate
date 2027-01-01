import { expect, it } from 'vitest';
import { ds } from '../../design-system/tokens';

const classes = (name: keyof typeof ds) => ds[name].split(/\s+/);

it.each(['layout', 'card', 'disclosurePanel', 'dialogPanel'] as const)('gives %s less padding on a phone than on a wide screen', (name) => {
  const all = classes(name);
  expect(all.some((item) => /^p[xy]?-4$/.test(item))).toBe(true);
  expect(all.some((item) => /^sm:p[xy]?-6$/.test(item))).toBe(true);
  expect(all.some((item) => /^p[xy]?-6$/.test(item))).toBe(false);
});

it.each(['card', 'stack', 'stackTight', 'cardStack', 'runtimeEnvironment', 'runPage', 'moreBody', 'resultRow'] as const)('lets %s shrink with the page instead of growing with its content', (name) => {
  expect(classes(name)).toContain('min-w-0');
});

it.each(['homePage', 'rowList', 'rowTitle', 'rowLink'] as const)('wraps a long name without spaces in %s', (name) => expect(classes(name)).toContain('[overflow-wrap:anywhere]'));

it.each(['fileName', 'digest', 'deviceCode'] as const)('breaks a long %s anywhere', (name) => expect(classes(name)).toContain('break-all'));

it('scrolls a wide table inside its own area, shows focus on it, and wraps long column names', () => {
  expect(classes('tableScroll')).toEqual(expect.arrayContaining(['max-w-full', 'overflow-auto', 'focus-visible:outline-2']));
  expect(classes('tableHeaderCell')).toContain('break-words');
  expect(classes('tableHeaderCell')).not.toContain('whitespace-nowrap');
});

it('never breaks the word Sheet to make room for the choice beside it', () => expect(classes('tableSheet')).toContain('[&>:first-child]:shrink-0'));

it.each(['btnMain', 'btnPlain', 'btnPrimary', 'btnExample', 'navLink', 'navNew', 'sheetLink', 'amountInput', 'amountUnit'] as const)('makes %s at least 44 pixels high', (name) => expect(classes(name)).toContain('min-h-11'));

it('provides every documented semantic class', () => {
  for (const name of ['page', 'card', 'btnPrimary', 'btnGhost', 'navLink', 'navNew', 'tabBar', 'surface', 'textMuted'] as const) {
    expect(ds[name].trim().length).toBeGreaterThan(0);
  }
});
