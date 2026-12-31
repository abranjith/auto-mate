import type { RunIntentResponse, VerificationReport as Report } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { AssumptionList } from './assumption-list';
import { RuntimeNote } from './runtime-note';
import { VerificationReport } from './verification-report';

/** "3 of 3 tests passed against 200 synthetic rows.", or null when the tests reported no counts. */
function testsLine({ total, passed, fixtureRowCount }: RunIntentResponse['intent']['tests']): string | null {
  if (total === null || passed === null) return null;
  return `${passed} of ${total} tests passed${fixtureRowCount === null ? '' : ` against ${fixtureRowCount} synthetic rows`}.`;
}

/** What sits behind the technical switch on the approval screen. None of it is needed to decide. */
export function IntentTechnicalDetails({ intent, report }: { intent: RunIntentResponse['intent']; report?: Report }) {
  const tests = testsLine(intent.tests);
  const technical = intent.assumptions.filter((assumption) => assumption.technical);
  return <section className={ds.stackTight} aria-label="Technical details">
    <h3 className={ds.fieldLabel}>Technical details</h3>
    <p className={ds.small}>{intent.verdict}</p>
    {tests ? <p className={ds.small}>{tests}</p> : null}
    <p className={ds.small}>Code version <span className={ds.digest}>{intent.codeVersion.shortDigest}</span></p>
    {intent.reuse ? <p className={ds.small}>Saved code <span className={ds.digest}>{intent.reuse.revisionDigestShort}</span> · fit check: {intent.reuse.compatibility.status}</p> : null}
    {technical.length ? <AssumptionList assumptions={technical} /> : null}
    {report ? <VerificationReport report={report} /> : <RuntimeNote description={intent.runtime.description} />}
  </section>;
}
