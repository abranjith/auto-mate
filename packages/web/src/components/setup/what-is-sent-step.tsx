import { SAMPLE_ROW_COUNT } from '@automate/core';
import { useSetupEvent } from '../../api/setup-queries';
import { ds } from '../../design-system/tokens';
import { UnrestrictedRunNotice } from '../safeguards/unrestricted-run-notice';
import { useNoticeDismissed } from '../safeguards/use-notice-dismissed';
import { useOnce } from '../shared/use-once';
// The real text for the pothole sample. A server test renders it again and fails when it differs.
import sampleText from './potholes-sent.txt?raw';

/**
 * Step 2 of setup: what is sent to the AI service, and what runs here (UX-022).
 *
 * **Got it** records that this was read. It is not a consent: each task still
 * has its own review before anything about a file is sent.
 *
 * @param props.service The AI service as Pi names it.
 * @returns The panel's content.
 * @example <WhatIsSentStep service="Acme" onDone={next} />
 */
export function WhatIsSentStep({ service, onDone }: { readonly service: string; readonly onDone: () => void }) {
  const record = useSetupEvent();
  const action = useOnce();
  const [, dismissNotice] = useNoticeDismissed();
  const confirm = (): void => void action.run(async () => { await record('disclosure_seen'); dismissNotice(); onDone(); });
  return <>
    <h2 className={ds.panelTitle} tabIndex={-1}>What is sent to {service}</h2>
    <p>Nothing about a file is sent until you approve it for that task.</p>
    <div className={ds.sentLines}>
      <div className={ds.sentLine}><h3 className={ds.subheading}>Sent</h3><ul className={ds.bullets}>
        <li>Your request, in your own words</li>
        <li>For each file: its name, size, column names and types, summary figures, and up to {SAMPLE_ROW_COUNT} example rows</li>
        <li>Details about errors, if you allow it. Values are removed first.</li>
      </ul></div>
      <div className={ds.sentLine}><h3 className={ds.subheading}>Not sent</h3><p>The whole file.</p></div>
    </div>
    <p className={ds.small}>Example rows and summary figures can include real values from your file. {service}&apos;s own terms decide how it uses what it receives.</p>
    <details><summary className={ds.foldSummary}>See what would be sent for a sample file</summary><pre className={ds.exactText} tabIndex={0}>{sampleText}</pre></details>
    <h2 className={ds.panelTitle}>What runs on your computer</h2>
    <UnrestrictedRunNotice />
    <div><button type="button" className={ds.btnMain} disabled={action.pending} onClick={confirm}>{action.error ? 'Try again' : 'Got it'}</button></div>
    {action.error ? <p role="alert" className={ds.dangerText}>{action.error}</p> : null}
  </>;
}
