import { useState, type ReactNode } from 'react';
import { describeColumns, describeRows, type EvidenceInput, type EvidenceTable } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { UntrustedText } from '../shared/untrusted-text';

/** Most column names or input tables shown before **Show all**. */
export const SHORT_LIST_LIMIT = 10;

/** The first few items, and a button for the rest. */
export function useShortList<T>(items: readonly T[], what: string): { shown: readonly T[]; more: ReactNode } {
  const [all, setAll] = useState(false);
  const cut = items.length > SHORT_LIST_LIMIT;
  return { shown: all || !cut ? items : items.slice(0, SHORT_LIST_LIMIT), more: cut ? <button type="button" className={ds.linkButton} aria-expanded={all} aria-label={all ? `Show fewer ${what}` : `Show all ${what}`} onClick={() => setAll(!all)}>{all ? 'Show fewer' : 'Show all'}</button> : null };
}

/** One sentence about columns, with the names it introduces. The names come from a file or a script: text only. */
function ColumnLine({ text, names, left }: { text: string; names: readonly string[]; left: number }) {
  const { shown, more } = useShortList(names, 'column names');
  const isAll = shown.length === names.length;
  return <div className={ds.small}>{text}{shown.map((name, index) => <span key={index}>{index ? ', ' : ' '}<UntrustedText value={name} /></span>)}{names.length ? (isAll ? left ? `, and ${left.toLocaleString('en-US')} more.` : '.' : '…') : null} {more}</div>;
}

/** One table's count beside the input's, the difference, and the columns that changed. */
export function TableFacts({ table, inputs, showSheet }: { table: EvidenceTable; inputs: readonly EvidenceInput[]; showSheet: boolean }) {
  const rows = describeRows(table, inputs);
  return <div>
    {showSheet && table.sheetName !== null ? <p className={ds.small}>Sheet “<UntrustedText value={table.sheetName} />”</p> : null}
    <p className={ds.figure}><span aria-hidden="true">{rows.before === null ? null : <>{rows.before}<span className={ds.figureArrow}>→</span></>}{rows.after}</span><span className={ds.srOnly}>{rows.spoken}</span></p>
    {rows.difference ? <p className={ds.small}>{rows.difference}</p> : null}
    {describeColumns(table).map((line) => <ColumnLine key={line.text} text={line.text} names={line.names} left={line.more} />)}
  </div>;
}
