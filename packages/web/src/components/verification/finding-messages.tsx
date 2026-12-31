import type { VerificationFinding } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { UntrustedText } from '../shared/untrusted-text';

/** What a check said, without rule codes. A message may quote generated code, so it is text only. */
export function FindingMessages({ findings }: { findings: readonly VerificationFinding[] }) {
  return <ul className={ds.bullets}>{findings.map(({ id, message, filePath, line }) => <li key={id} className={ds.wrapText}>
    <UntrustedText value={message} />
    {filePath ? <span className={ds.source}>{filePath}{line === null ? '' : `, line ${line}`}</span> : null}
  </li>)}</ul>;
}
