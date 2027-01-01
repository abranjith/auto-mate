import type { VerificationReport as Report } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { useShowTechnical } from '../shared/use-technical-details';
import { FindingMessages } from './finding-messages';
import { CHECK_LABELS, VerificationReport } from './verification-report';

/** Why the checks stopped a run. Always shown: a person cannot act on a reason they cannot see. Broken safeguard rules are listed with the result instead (`CodeProblems`). */
export function BlockingFindings({ report }: { report: Report }) {
  const technical = useShowTechnical();
  const stopped = report.checks.map((check) => ({ check, findings: report.findings.filter(({ checkKey, isBlocking }) => isBlocking && checkKey === check.checkKey) }))
    
    .filter(({ check }) => !(check.checkKey === 'safeguard' && check.status === 'failed'))
    .filter(({ check, findings }) => findings.length > 0 || (check.isBlocking && (check.status === 'failed' || check.status === 'errored')));
  return <section className={ds.section} aria-label="What the checks found">
    <h2 className={ds.panelTitle}>What the checks found</h2>
    <p>{report.summary}</p>
    {stopped.length ? <ul className={ds.lineList}>{stopped.map(({ check, findings }) => <li key={check.checkKey}><strong>{CHECK_LABELS[check.checkKey]}</strong><span className={ds.source}>{check.summary}</span><FindingMessages findings={findings} /></li>)}</ul> : null}
    {technical ? <VerificationReport report={report} /> : null}
  </section>;
}
