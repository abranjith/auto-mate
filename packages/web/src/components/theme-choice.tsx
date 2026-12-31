import { useState } from 'react';
import { chooseTheme, savedTheme, type ThemeChoice as Choice } from '../design-system/theme';
import { OptionList } from './shared/option-list';

const OPTIONS: readonly { readonly id: Choice; readonly label: string }[] = [
  { id: 'system', label: 'Match this computer' }, { id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' },
];

/** Choose how the app looks (UX-006). @returns Three options that apply at once and are remembered in this browser. */
export function ThemeChoice() {
  const [choice, setChoice] = useState<Choice>(savedTheme);
  const choose = (id: string): void => { const next = id as Choice; setChoice(next); chooseTheme(next); };
  return <OptionList name="appearance" legend="Appearance" hideLegend options={OPTIONS} value={choice} onChange={choose} />;
}
