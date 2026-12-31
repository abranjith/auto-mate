import { ds } from '../../design-system/tokens';
import { UntrustedText } from '../shared/untrusted-text';

/** What the script claims it did to the data. It is kept apart from the counts, because nobody has checked it. */
export function ScriptAccount({ account }: { account: readonly string[] | null }) {
  return <section className={ds.stackTight} aria-label="What the script says it did">
    <h3 className={ds.subheading}>What the script says it did</h3>
    {account === null ? <p>The script did not say.</p> : account.length === 0 ? <p>The script says it dropped and changed nothing.</p> : <ul className={ds.bullets}>{account.map((note, index) => <li key={index} className={ds.wrapText}><UntrustedText value={note} /></li>)}</ul>}
    {account === null ? null : <p className={ds.smallMuted}>Auto-Mate has not checked this.</p>}
  </section>;
}
