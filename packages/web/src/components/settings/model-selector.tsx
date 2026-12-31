import { useRef, useState } from 'react';
import type { AgentConfig, AgentConfigUpdate, ProviderCatalogEntryResponse } from '@automate/core';
import { ds } from '../../design-system/tokens';

/** Reasoning levels the adapter accepts; an unknown value is rejected at session open. */
const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

/** Props for {@link ModelSelector}. */
export interface ModelSelectorProps {
  readonly config: AgentConfig;
  /** The services with a sign-in, which are the ones that can be chosen. */
  readonly providers: readonly ProviderCatalogEntryResponse[];
  readonly saving: boolean;
  readonly errorMessage?: string;
  readonly onSave: (update: AgentConfigUpdate) => void;
}

/** One labelled list. */
function Select({ id, label, value, options, disabled, onChange }: { readonly id: string; readonly label: string; readonly value: string; readonly options: readonly { id: string; label: string }[]; readonly disabled: boolean; readonly onChange: (value: string) => void }) {
  return <div className={ds.fieldGroup}>
    <label className={ds.fieldLabel} htmlFor={id}>{label}</label>
    <select id={id} className={ds.fieldInput} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
      {options.some((option) => option.id === value) ? null : <option value={value}>{value === '' ? 'Choose one' : value}</option>}
      {options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
    </select>
  </div>;
}

/**
 * Choose another service or model among those with a sign-in.
 *
 * Changing the service takes the model Pi suggests for it, or asks. It never
 * takes the first model of a list, which can be an old or costly one.
 *
 * @param props See {@link ModelSelectorProps}.
 * @returns The selection form.
 * @example <ModelSelector config={config} providers={providers} saving={false} onSave={save} />
 */
export function ModelSelector({ config, providers, saving, errorMessage, onSave }: ModelSelectorProps) {
  const [provider, setProvider] = useState(config.provider);
  const [model, setModel] = useState(config.model);
  const [thinking, setThinking] = useState(config.thinking ?? 'high');
  const sent = useRef(false);
  if (!saving) sent.current = false;
  const entry = providers.find(({ id }) => id === provider);
  const changed = provider !== config.provider || model !== config.model || thinking !== (config.thinking ?? 'high');
  const choose = (id: string): void => { setProvider(id); setModel(id === config.provider ? config.model : providers.find((item) => item.id === id)?.suggestedModel ?? ''); };
  const save = (): void => {
    if (sent.current) return;
    sent.current = true;
    onSave({ provider, model, thinking, auth: config.auth });
  };
  return <div className={ds.section}>
    <Select id="agent-provider" label="AI service" value={provider} options={providers} disabled={saving} onChange={choose} />
    <Select id="agent-model" label="AI model" value={model} options={entry?.models ?? []} disabled={saving} onChange={setModel} />
    <Select id="agent-thinking" label="How long it thinks" value={thinking} options={THINKING_LEVELS.map((level) => ({ id: level, label: level }))} disabled={saving} onChange={setThinking} />
    <p className={ds.smallMuted}>If the service or model changes, you approve files again.</p>
    {errorMessage === undefined ? null : <p className={ds.dangerText} role="alert">{errorMessage}</p>}
    <div className={ds.row}><button type="button" className={ds.btnMain} disabled={!changed || model === '' || saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</button></div>
  </div>;
}
