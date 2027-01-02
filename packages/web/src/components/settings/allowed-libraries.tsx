import { useRef } from 'react';
import { LIBRARY_LOOKUP_NOTE, formatDay } from '@automate/core';
import { messageFor } from '../../api/agent-queries';
import { useAllowedLibraries, useRemoveAllowedLibrary } from '../../api/library-queries';
import { ds } from '../../design-system/tokens';

/** The libraries a person agreed to add, each with a way to be asked again. */
export function AllowedLibraries() {
  const libraries = useAllowedLibraries();
  const remove = useRemoveAllowedLibrary();
  const removing = useRef(false);
  const forget = (name: string) => {
    if (removing.current) return;
    removing.current = true;
    remove.mutate(name, { onSettled: () => { removing.current = false; } });
  };
  const list = libraries.data?.libraries ?? [];
  return <section className={ds.section} aria-labelledby="added-libraries">
    <h2 id="added-libraries" className={ds.panelTitle}>Libraries you’ve added</h2>
    {libraries.isPending ? <p className={ds.smallMuted}>Loading…</p> : null}
    {libraries.isError ? <p className={ds.dangerText} role="alert">{messageFor(libraries.error)}</p> : null}
    {libraries.isSuccess && list.length === 0 ? <p>None yet. Auto-Mate asks you before the AI adds a library that isn’t widely known.</p> : null}
    {list.length > 0 ? <><p>The AI can use these in new tasks without asking you. Each one is checked again every time.</p>
      <ul className={ds.rowList}>{list.map(({ name, origin, allowedAt }) => <li key={name} className={ds.libraryRow}>
        <span><strong>{name}</strong><span className={ds.source}>Added {formatDay(allowedAt)}{origin ? `, built from ${origin}` : ''}</span></span>
        <button type="button" className={ds.btnPlainSmall} aria-label={`Remove ${name}`} disabled={remove.isPending} onClick={() => forget(name)}>Remove</button>
      </li>)}</ul>
      <p className={ds.smallMuted}>Remove means Auto-Mate asks you again next time. Saved tasks that use the library keep working.</p></> : null}
    {remove.isError ? <p className={ds.dangerText} role="alert">{messageFor(remove.error)}</p> : null}
    <p className={ds.smallMuted}>{LIBRARY_LOOKUP_NOTE}</p>
  </section>;
}
