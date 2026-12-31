import { useEffect, useRef } from 'react';
import { ds } from '../../design-system/tokens';

/**
 * Ask before a ready-made request replaces what the person wrote (UX-027).
 *
 * @returns The question, with focus on the button that keeps their words.
 * @example <ReplaceQuestion onReplace={replace} onKeep={close} />
 */
export function ReplaceQuestion({ onReplace, onKeep }: { readonly onReplace: () => void; readonly onKeep: () => void }) {
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => { keep.current?.focus(); }, []);
  return <div className={ds.noteWarning} role="group" aria-label="Replace what you wrote?">
    <p>Replace what you wrote?</p>
    <div className={ds.row}><button type="button" className={ds.btnPlainSmall} onClick={onReplace}>Replace</button><button ref={keep} type="button" className={ds.btnPlainSmall} onClick={onKeep}>Keep mine</button></div>
  </div>;
}
