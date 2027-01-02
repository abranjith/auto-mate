import { ACCESS_NOT_RECORDED, ADDED_LIBRARY_NOTE, NO_ACCESS_BUT_LIBRARIES, NO_ACCESS_SENTENCE, describeAccess, describeOtherLibraries, nameAccess, type RunIntentResponse } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { UntrustedText } from '../shared/untrusted-text';

type Access = RunIntentResponse['intent']['access'];
type Libraries = RunIntentResponse['intent']['libraries'];

/**
 * The websites, other folders, other programs, and added libraries the code uses, in the
 * application's words, each with the AI's reason. A missing record is said to
 * be missing, never shown as none.
 *
 * @param props.access What the rules found, or null when it was not recorded.
 * @param props.libraries What was added for this code; nothing when it needs only the included libraries.
 * @returns One line for each, or one sentence.
 * @example <AccessList access={intent.access} />
 */
export function AccessList({ access, libraries }: { readonly access: Access; readonly libraries?: Libraries }) {
  if (libraries) return <div className={ds.stackTight}><AddedLibraries libraries={libraries} />{access?.length === 0 ? <p>{NO_ACCESS_BUT_LIBRARIES}</p> : <AccessList access={access} />}</div>;
  if (access === null) return <p>{ACCESS_NOT_RECORDED}</p>;
  if (access.length === 0) return <p>{NO_ACCESS_SENTENCE}</p>;
  return <ul className={ds.lineList}>{access.map((entry) => <li key={`${entry.kind} ${entry.target}`}>
    <strong><UntrustedText value={nameAccess(entry)} /></strong>: {describeAccess(entry)}
    <span className={ds.source}>{entry.reason === null ? 'The AI gave no reason.' : <>The AI’s reason: “<UntrustedText value={entry.reason} />”</>}</span>
  </li>)}</ul>;
}

/** Every library that was asked for, and how many came with them. */
function AddedLibraries({ libraries: { requested, others } }: { readonly libraries: NonNullable<Libraries> }) {
  const more = describeOtherLibraries(others, requested.length);
  return <ul className={ds.lineList}>{requested.map(({ name, version }) => <li key={name}><strong>{name} {version}</strong>: {ADDED_LIBRARY_NOTE}</li>)}{more ? <li>{more}</li> : null}</ul>;
}
