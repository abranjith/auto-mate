import { ACCESS_NOT_RECORDED, NO_ACCESS_SENTENCE, describeAccess, nameAccess, type RunIntentResponse } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { UntrustedText } from '../shared/untrusted-text';

type Access = RunIntentResponse['intent']['access'];

/**
 * The websites, other folders, and other programs the code uses, in the
 * application's words, each with the AI's reason. A missing record is said to
 * be missing, never shown as none.
 *
 * @param props.access What the rules found, or null when it was not recorded.
 * @returns One line for each, or one sentence.
 * @example <AccessList access={intent.access} />
 */
export function AccessList({ access }: { readonly access: Access }) {
  if (access === null) return <p>{ACCESS_NOT_RECORDED}</p>;
  if (access.length === 0) return <p>{NO_ACCESS_SENTENCE}</p>;
  return <ul className={ds.lineList}>{access.map((entry) => <li key={`${entry.kind} ${entry.target}`}>
    <strong><UntrustedText value={nameAccess(entry)} /></strong>: {describeAccess(entry)}
    <span className={ds.source}>{entry.reason === null ? 'The AI gave no reason.' : <>The AI’s reason: “<UntrustedText value={entry.reason} />”</>}</span>
  </li>)}</ul>;
}
