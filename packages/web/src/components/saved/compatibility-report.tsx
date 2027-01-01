import { describeCompatibilityFinding, describeCompatibilityStatus, type CompatibilityReport as Report } from '@automate/core';
import { ds } from '../../design-system/tokens';

/** What fits and what does not, in words. Findings that need no attention are left out. */
export function CompatibilityReport({ report }: { report: Report }) {
  return <section className={ds.stackTight} aria-label="Fit check"><p role="status" className={report.status === 'compatible' ? ds.successText : report.status === 'incompatible' ? ds.dangerText : ds.warningText}>{describeCompatibilityStatus(report.status)}</p>
    <ul className={ds.noteList}>{report.findings.filter((finding) => finding.severity !== 'info').map((finding, index) => { const words = describeCompatibilityFinding(finding); return <li key={index}><strong>{words.headline}</strong> — {words.detail}</li>; })}</ul>
  </section>;
}
