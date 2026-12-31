import { useEffect, useRef, useState } from 'react';
import { HISTORY_SEARCH_MAX_CHARS, RESULT_TYPE_GROUPS, RESULT_TYPE_GROUP_KEYS } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { countFilters, type ResultsSearch } from './results-search';

const SEARCH_DELAY_MS = 300;

/** Filters to change. An undefined one is taken away. */
export type ResultsChange = { readonly [Key in keyof ResultsSearch]?: ResultsSearch[Key] | undefined };
/** Change some filters and keep the others. Keep it stable: a new one restarts the search delay. */
export type OnResultsChange = (change: ResultsChange) => void;

/** The search box. It keeps what is being typed, and passes it on once typing stops. */
function SearchField({ q, onChange }: { q: string; onChange: OnResultsChange }) {
  const [input, setInput] = useState(q);
  const sent = useRef(q);
  // Follow the address when something else changed it, and never when it only repeats what was typed here.
  useEffect(() => { if (q !== sent.current) { sent.current = q; setInput(q); } }, [q]);
  useEffect(() => {
    const term = input.trim();
    if (term === sent.current) return;
    const timer = setTimeout(() => { sent.current = term; onChange({ q: term || undefined }); }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [input, onChange]);
  return <div><label htmlFor="results-search" className={ds.srOnly}>Search your results</label><input id="results-search" type="search" className={ds.fieldInput} placeholder="Search your results" value={input} maxLength={HISTORY_SEARCH_MAX_CHARS} onChange={(event) => setInput(event.target.value)} /></div>;
}

/** One date. It keeps its own text, because the address answers too late for a year that is still being typed. */
function DateField({ label, value, onChange, problemId }: { label: string; value: string; onChange: (value: string | undefined) => void; problemId: string | undefined }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return <label className={ds.fieldGroup}><span className={ds.fieldLabel}>{label}</span><input type="date" className={ds.fieldInput} value={text} aria-invalid={problemId !== undefined} aria-describedby={problemId} onChange={(event) => { setText(event.target.value); onChange(event.target.value || undefined); }} /></label>;
}

/** Search, and one button that opens the rest and always says how much of it is on (UX-049). */
export function ResultsFilters({ search, onChange, dateProblem }: { search: ResultsSearch; onChange: OnResultsChange; dateProblem: string | null }) {
  const [open, setOpen] = useState(false);
  const on = countFilters(search);
  const problemId = dateProblem ? 'results-date-problem' : undefined;
  return <div className={ds.section}>
    <div className={ds.searchRow}>
      <SearchField q={search.q ?? ''} onChange={onChange} />
      <button type="button" className={ds.btnPlain} aria-expanded={open} onClick={() => setOpen(!open)}>Filters{on > 0 ? ` (${on} on)` : ''}</button>
    </div>
    {open ? <>
      <div role="group" aria-label="Kind" className={ds.filterGroup}>
        <button type="button" className={ds.btnToggle} aria-pressed={search.type === undefined} onClick={() => onChange({ type: undefined })}>All</button>
        {RESULT_TYPE_GROUP_KEYS.map((key) => <button key={key} type="button" className={ds.btnToggle} aria-pressed={search.type === key} onClick={() => onChange({ type: key })}>{RESULT_TYPE_GROUPS[key].label}</button>)}
        <button type="button" className={ds.btnToggle} aria-pressed={search.favorites === true} onClick={() => onChange({ favorites: search.favorites ? undefined : true })}>Favorites</button>
      </div>
      <div className={ds.dateRow}>
        <DateField label="Made from" value={search.from ?? ''} problemId={problemId} onChange={(from) => onChange({ from })} />
        <DateField label="Made to" value={search.to ?? ''} problemId={problemId} onChange={(to) => onChange({ to })} />
      </div>
    </> : null}
    {dateProblem ? <p id="results-date-problem" role="alert" className={ds.dangerText}>{dateProblem}</p> : null}
  </div>;
}
