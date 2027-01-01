import { useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { APP_OPEN_ELSEWHERE, APP_SAVING_OFF, APP_STORAGE_FULL, describeOpenProblem, type AppDetail } from '@automate/core';
import { appContentUrl, useRefreshApps } from '../../api/mini-app-queries';
import { ds } from '../../design-system/tokens';
import { UntrustedText } from '../shared/untrusted-text';
import { useOnce } from '../shared/use-once';
import type { AppBridge, SavingState } from './app-bridge';
import { NO_DATA, savedStore, savingAllowed } from './app-data-store';
import { AppFrame } from './app-frame';

type Reason = Extract<SavingState, { kind: 'not_saving' }>['reason'];

/** Why nothing is saved now, in one sentence. */
function describeReason(reason: Reason): string {
  switch (reason) {
    case 'unavailable': return APP_SAVING_OFF;
    case 'conflict': return APP_OPEN_ELSEWHERE;
    case 'too_large': return APP_STORAGE_FULL;
    case 'too_many': return 'The app saves too often, so the last change was not saved.';
    case 'load_failed': return 'What you saved could not be loaded, so nothing is saved over it. Reload to try again.';
    case 'stopped': return 'The app sent too many messages, so saving has stopped. Reload to start it again.';
    case 'failed': return 'The last change could not be saved. Check that Auto-Mate is still running.';
  }
}
/** What another start of the app can solve. */
const RELOAD_HELPS: readonly Reason[] = ['conflict', 'load_failed', 'stopped'];

/** The bar outside the app: the way out, its name, and what happens to the data (UX-064). */
function AppBar({ name, saving, closing, onClose, onReload, onSeeData }: { readonly name: string; readonly saving: SavingState | null; readonly closing: boolean; readonly onClose: () => void; readonly onReload: () => void; readonly onSeeData: () => void }) {
  const reason = saving?.kind === 'not_saving' ? saving.reason : null;
  return <header className={ds.appBar}>
    <div className={ds.appBarRow}>
      <button type="button" className={ds.btnPlainSmall} disabled={closing} onClick={onClose}>{closing ? 'Closing…' : 'Close'}</button>
      <h1 className={ds.appBarName}><UntrustedText value={name} /></h1>
      <span role="status" className={reason ? ds.warningText : ds.smallMuted}>{reason ? 'Not saving' : saving?.kind === 'saving' ? 'Saving…' : saving ? 'Saved' : ''}</span>
    </div>
    {reason ? <p role="alert" className={ds.appBarReason}><span>{describeReason(reason)}</span>
      {RELOAD_HELPS.includes(reason) ? <button type="button" className={ds.btnPlainSmall} onClick={onReload}>Reload</button> : null}
      {reason === 'too_large' ? <button type="button" className={ds.linkButton} onClick={onSeeData}>Close and export it</button> : null}</p> : null}
  </header>;
}

/** An accepted app at full size. This is the only page that starts one. */
export function OpenApp({ app }: { readonly app: AppDetail }) {
  const allowed = savingAllowed();
  const start = () => (allowed ? savedStore(app.id) : NO_DATA);
  const firstState: SavingState | null = allowed ? null : { kind: 'not_saving', reason: 'unavailable' };
  const [{ opening, store }, setOpening] = useState(() => ({ opening: 0, store: start() }));
  const [saving, setSaving] = useState<SavingState | null>(firstState);
  const [problem, setProblem] = useState('');
  const bridge = useRef<AppBridge | null>(null);
  const navigate = useNavigate();
  const refresh = useRefreshApps();
  const leaving = useOnce();
  const reload = (): void => { setProblem(''); setSaving(firstState); setOpening({ opening: opening + 1, store: start() }); };
  const close = () => leaving.run(async () => {
    if (allowed) await bridge.current?.finish();
    void refresh();
    await navigate({ to: '/apps/$appId', params: { appId: String(app.id) } });
  });
  return <div className={ds.openApp}>
    <AppBar name={app.name} saving={saving} closing={leaving.pending} onClose={() => void close()} onReload={reload} onSeeData={() => void close()} />
    {problem ? <div role="alert" className={ds.openAppProblem}><p>{problem}</p><button type="button" className={ds.btnPlain} onClick={reload}>Open it again</button></div>
      : <AppFrame key={opening} bridge={bridge} src={appContentUrl(app.id)} title={app.name} store={store} className={ds.openAppFrame} {...(allowed ? { onSaving: setSaving } : {})} onUnreachable={() => setProblem('This app could not be opened.')} onLeft={() => setProblem(describeOpenProblem({ kind: 'left' }))} />}
  </div>;
}
