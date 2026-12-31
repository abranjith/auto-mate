// What a person judges a result by (FEAT-117 TASK-011): each file with its own
// count, then the script's own account. Counts are facts and the account is a
// claim, so they never share a heading or a type size. Whatever could not be
// measured is said in words; it never blocks the review.
import { EVIDENCE_LIMIT_NOTE, EVIDENCE_NOT_RECORDED, EVIDENCE_NO_TABLES, describeEmptyTable, describeEvidenceGap, describeInputTable, describeOutputState, filledTables, type ArtifactListResponse, type EvidenceInput, type ResultEvidence } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { ArtifactList } from '../artifacts/artifact-list';
import { UntrustedText } from '../shared/untrusted-text';
import { ScriptAccount } from './script-account';
import { TableFacts, useShortList } from './table-facts';

/** The evidence of a run: `loading`, or null for a run from before outputs were measured. */
export type EvidenceState = ResultEvidence | null | 'loading';

/** Tables with no rows, pointed out before anything else. It may be right, so the note does not call it a mistake. */
export function EmptyTableNotices({ evidence }: { evidence: EvidenceState }) {
  if (evidence === null || evidence === 'loading') return null;
  const empty = evidence.facts.outputs.flatMap(({ artifactId, filename, tables }) => tables.flatMap((table, index) => { const words = describeEmptyTable(filename, table); return words ? [{ key: `${artifactId}:${index}`, ...words }] : []; }));
  return empty.length ? <div className={ds.noteWarning}>{empty.map(({ key, headline, detail }) => <p key={key} className={ds.wrapText}><span className={ds.warningText}>{headline}</span> {detail}</p>)}</div> : null;
}

/** Every input table's count, for a run whose outputs cannot be set against one of them. */
function InputCounts({ inputs }: { inputs: readonly EvidenceInput[] }) {
  const { shown, more } = useShortList(inputs, 'tables you gave');
  return <section aria-label="What you gave it"><h3 className={ds.subheading}>What you gave it</h3><ul className={ds.bullets}>{shown.map((input, index) => <li key={index} className={ds.wrapText}><UntrustedText value={describeInputTable(input)} /></li>)}</ul>{more}</section>;
}

/** The lines under the files: what the counts mean, or why there are none. */
function evidenceNotes(evidence: EvidenceState): string[] {
  if (evidence === 'loading') return ['Counting rows and columns…'];
  if (evidence === null) return [EVIDENCE_NOT_RECORDED];
  const gap = describeEvidenceGap(evidence);
  if (evidence.status === 'unavailable') return gap ? [gap] : [];
  if (evidence.facts.outputs.every(({ state }) => state === 'not_a_table')) return [EVIDENCE_NO_TABLES];
  return [...(gap ? [gap] : []), EVIDENCE_LIMIT_NOTE];
}

/** The files a run made, each with its count, and what the script says it did. */
export function ResultEvidencePanel({ list, evidence, account }: { list: ArtifactListResponse; evidence: EvidenceState; account: readonly string[] | null | 'loading' }) {
  const facts = evidence === null || evidence === 'loading' ? null : evidence.facts;
  const inputs = facts?.inputs ?? [];
  const outputs = new Map(facts?.outputs.map((output) => [output.artifactId, output]));
  const factsFor = (artifactId: number) => {
    const output = outputs.get(artifactId);
    if (!output) return null;
    const problem = describeOutputState(output.state);
    return problem ? <p className={ds.small}>{problem}</p> : output.tables.map((table, index) => <TableFacts key={index} table={table} inputs={inputs} showSheet={output.tables.length > 1} />);
  };
  return <>
    {list.artifacts.length > 0 && inputs.length > 0 && filledTables(inputs).length !== 1 ? <InputCounts inputs={inputs} /> : null}
    <ArtifactList list={list} factsFor={factsFor} />
    {list.artifacts.length > 0 ? <div role="status">{evidenceNotes(evidence).map((note) => <p key={note} className={ds.smallMuted}>{note}</p>)}</div> : null}
    {account === 'loading' ? null : <ScriptAccount account={account} />}
  </>;
}
