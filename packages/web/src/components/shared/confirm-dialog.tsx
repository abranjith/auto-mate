import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ds } from '../../design-system/tokens';

export interface ConfirmDialogProps {
  readonly title: string;
  readonly children: ReactNode;
  /** The button that goes ahead, and what it says while it works. */
  readonly confirmLabel: string;
  readonly pendingLabel: string;
  /** The button that changes nothing. It has the focus when the dialog opens. */
  readonly keepLabel: string;
  readonly danger?: boolean;
  readonly pending: boolean;
  readonly error?: string | null;
  onConfirm(): void;
  onClose(): void;
}

/** Ask before a change that matters. Focus starts on the button that changes nothing, and returns to where it was on closing. */
export function ConfirmDialog({ title, children, confirmLabel, pendingLabel, keepLabel, danger = false, pending, error, onConfirm, onClose }: ConfirmDialogProps) {
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement;
    const root = document.getElementById('root');
    if (root) root.inert = true;
    keep.current?.focus();
    return () => { if (root) root.inert = false; if (before instanceof HTMLElement && before.isConnected) before.focus(); };
  }, []);
  return createPortal(<div className={ds.dialogBackdrop} onKeyDown={(event) => { if (event.key === 'Escape' && !pending) onClose(); }}>
    <div role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-description" className={ds.dialogPanel}>
      <h2 id="confirm-title" className={ds.panelTitle}>{title}</h2>
      <div id="confirm-description" className={ds.stackTight}>{children}</div>
      {error ? <p role="alert" className={ds.dangerText}>{error}</p> : null}
      <div className={ds.row}>
        <button ref={keep} type="button" className={ds.btnPlain} disabled={pending} onClick={onClose}>{keepLabel}</button>
        <button type="button" className={danger ? ds.btnFilledDanger : ds.btnMain} disabled={pending} onClick={onConfirm}>{pending ? pendingLabel : confirmLabel}</button>
      </div>
    </div>
  </div>, document.body);
}
