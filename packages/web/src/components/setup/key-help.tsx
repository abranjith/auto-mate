import { ds } from '../../design-system/tokens';

/** The one explanation of keys and costs, the same for every AI service. */
export function KeyHelp() {
  return <details>
    <summary className={ds.foldSummary}>New to this? What a key is, and what it costs</summary>
    <ul className={ds.bullets}>
      <li>Some services let you sign in with your account. Others need a key: a kind of password that you create on the service&apos;s website, usually under &quot;API keys&quot;.</li>
      <li>The service charges you for what you use. A paid chat subscription does not always include it.</li>
      <li>If you make a key, make a new one just for Auto-Mate, and set a spending limit if the service offers one.</li>
    </ul>
  </details>;
}
