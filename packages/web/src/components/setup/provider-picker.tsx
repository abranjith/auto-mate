import { useId, useState } from 'react';
import type { ProviderCatalogEntryResponse } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { OptionList } from '../shared/option-list';

/**
 * A search field above the list of AI services, with Pi's names in Pi's order (UX-016).
 *
 * @param props.providers What Pi reports.
 * @returns The picker. A chosen service stays chosen while the search hides it.
 * @example <ProviderPicker providers={providers} value={id} onChange={setId} disabled={false} />
 */
export function ProviderPicker({ providers, value, onChange, disabled }: {
  readonly providers: readonly ProviderCatalogEntryResponse[]; readonly value: string | null; readonly onChange: (id: string) => void; readonly disabled: boolean;
}) {
  const id = useId();
  const [search, setSearch] = useState('');
  const wanted = search.trim().toLowerCase();
  const found = providers.filter(({ label }) => label.toLowerCase().includes(wanted));
  return <div className={ds.fieldGroup}>
    <label className={ds.fieldLabel} htmlFor={id}>Find your AI service</label>
    <input id={id} type="search" className={ds.fieldInput} placeholder="Type part of its name" autoComplete="off" value={search} disabled={disabled} onChange={(event) => setSearch(event.target.value)}
      onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }} />
    {found.length > 0 ? <OptionList name={`${id}-service`} legend="AI services" hideLegend long options={found} value={value} onChange={onChange} disabled={disabled} /> : null}
    <p className={ds.smallMuted} role="status">{found.length === 0 ? 'No AI service has that in its name.' : `${found.length} ${found.length === 1 ? 'service' : 'services'}`}</p>
  </div>;
}
