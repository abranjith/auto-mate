import { useState } from 'react';
import { suggestRequests } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { ReplaceQuestion } from '../shared/replace-question';
import { useTaskDraft } from './task-draft';

/**
 * Ideas that fit the attached files. They are worked out in the browser from
 * the profiles the upload returned: nothing is sent, and choosing starts nothing.
 *
 * @returns The ideas, or nothing until every file is analyzed or when none fits.
 * @example <ExampleRequests />
 */
export function ExampleRequests() {
  const draft = useTaskDraft();
  const [asking, setAsking] = useState<string | null>(null);
  const { items } = draft.attachments;
  if (items.length === 0 || items.some(({ status }) => status !== 'ready')) return null;
  const examples = suggestRequests(items.map(({ result }) => result?.profiles ?? []));
  if (examples.length === 0) return null;
  const choose = (request: string): void => { if (draft.hasOwnText) setAsking(request); else draft.fill(request); };
  return <section className={ds.fieldGroup} aria-labelledby="example-requests">
    <h2 id="example-requests" className={ds.fieldLabel}>Ideas for this {items.length === 1 ? 'file' : 'set of files'}</h2>
    <ul className={ds.exampleList}>{examples.map(({ id, label, request }) => <li key={id}>
      <button type="button" className={ds.btnExample} onClick={() => choose(request)}>{label}</button>
      {asking === request ? <ReplaceQuestion onReplace={() => { draft.fill(request); setAsking(null); }} onKeep={() => setAsking(null)} /> : null}
    </li>)}</ul>
  </section>;
}
