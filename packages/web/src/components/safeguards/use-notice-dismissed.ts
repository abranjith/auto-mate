import { useState } from 'react';

const KEY = 'automate.unrestrictedRunNoticeSeen';

/** Safely read whether this browser has already shown the notice. */
function stored(): boolean {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}

/**
 * Remember in this browser that the first-use notice was read.
 * It is a notice, not a consent record, so nothing is sent to the server.
 * @returns Whether to hide it, and a function that hides it from now on.
 */
export function useNoticeDismissed(): readonly [boolean, () => void] {
  const [dismissed, setDismissed] = useState(stored);
  const dismiss = () => {
    setDismissed(true);
    try { localStorage.setItem(KEY, '1'); } catch { /* The notice still hides for this visit without storage. */ }
  };
  return [dismissed, dismiss] as const;
}
