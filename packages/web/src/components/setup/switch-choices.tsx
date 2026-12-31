import { useState } from 'react';
import type { ProviderCatalogEntryResponse } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { OptionList } from '../shared/option-list';
import type { SwitchControls } from './use-switch-sign-in';

/** One list and its button. */
function Choice({ legend, options, pending, onChoose }: { readonly legend: string; readonly options: readonly { id: string; label: string }[]; readonly pending: boolean; readonly onChoose: (id: string) => void }) {
  const [value, setValue] = useState<string | null>(null);
  return <div className={ds.section}>
    <OptionList name="switch-choice" legend={legend} options={options} value={value} onChange={setValue} disabled={pending} long={options.length > 6} />
    <div><button type="button" className={ds.btnMain} disabled={pending || value === null} onClick={() => { if (value !== null) onChoose(value); }}>{pending ? 'Checking…' : 'Use this one'}</button></div>
  </div>;
}

/**
 * Ask which AI service, or which model, when a switch could not decide.
 *
 * @param props.switching The switch in progress.
 * @param props.providers What Pi reports, for the models.
 * @returns The question, or nothing when there is none.
 * @example <SwitchChoices switching={switching} providers={catalog.providers} />
 */
export function SwitchChoices({ switching, providers }: { readonly switching: SwitchControls; readonly providers: readonly ProviderCatalogEntryResponse[] }) {
  const { last, pending, switchTo } = switching;
  if (last === null || last.response.outcome === 'used') return null;
  const { side, response: { outcome, provider, providers: available } } = last;
  if (outcome === 'choose_provider') return available.length === 0 ? null : <Choice key="provider" legend="Which AI service?" options={available} pending={pending} onChoose={(id) => switchTo(side, { provider: id })} />;
  const models = providers.find(({ id }) => id === provider)?.models ?? [];
  return <Choice key="model" legend="Which AI model should Auto-Mate use?" options={models} pending={pending} onChoose={(model) => switchTo(side, { ...(provider ? { provider } : {}), model })} />;
}
