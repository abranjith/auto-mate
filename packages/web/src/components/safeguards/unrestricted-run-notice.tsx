import { PILOT_RULES, UNRESTRICTED_RUN_NOTICE } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { useNoticeDismissed } from './use-notice-dismissed';

/** What Auto-Mate runs on this computer, what its check cannot do, and the pilot rules. The wording lives in core. */
export function UnrestrictedRunNotice() {
  return (
    <>
      <p>{UNRESTRICTED_RUN_NOTICE}</p>
      <h3 className={ds.subheading}>While you try this version</h3>
      <ul className={ds.gateList}>{PILOT_RULES.map((rule) => <li key={rule}>{rule}</li>)}</ul>
    </>
  );
}

/** The same notice on New task, until the person selects Got it. It never blocks the composer. */
export function FirstUseNotice() {
  const [dismissed, dismiss] = useNoticeDismissed();
  if (dismissed) return null;
  return (
    <section className={ds.firstUseNotice} aria-labelledby="first-use-notice">
      <h2 id="first-use-notice" className={ds.subheading}>Before your first task</h2>
      <UnrestrictedRunNotice />
      <button type="button" className={ds.btnNotice} onClick={dismiss}>Got it</button>
    </section>
  );
}
