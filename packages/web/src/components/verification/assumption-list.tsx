import { describeAssumptionSource, type Assumption } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { UntrustedText } from '../shared/untrusted-text';

/** Choices behind a run, each in full with who made it. Answers may be the AI's own words, so they are text only. */
export function AssumptionList({ assumptions }: { assumptions: readonly Assumption[] }) {
  return <ul className={ds.lineList}>{assumptions.map(({ source, question, answer }, index) => <li key={index}>
    {question === null ? <UntrustedText value={answer} /> : <><UntrustedText value={question} />{' '}<strong><UntrustedText value={answer} /></strong></>}
    <span className={ds.source}>{describeAssumptionSource(source)}</span>
  </li>)}</ul>;
}
