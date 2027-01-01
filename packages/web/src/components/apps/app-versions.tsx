import { useState } from 'react';
import type { AppVersionItem } from '@automate/core';
import { restoreAppVersion, useAppVersions, useRefreshApps } from '../../api/mini-app-queries';
import { ds } from '../../design-system/tokens';
import { ConfirmDialog } from '../shared/confirm-dialog';
import { UntrustedText } from '../shared/untrusted-text';
import { useOnce } from '../shared/use-once';
import { LoadProblem } from './load-problem';

function VersionRow({ version, inUse, index, onRestore }: { readonly version: AppVersionItem; readonly inUse: boolean; readonly index: number; readonly onRestore: () => void }) {
  const titleId = `app-version-${version.number}`;
  return <li className={ds.revisionRow} data-version-index={index} tabIndex={-1}><div className={ds.stackTight}>
    <p id={titleId} className={ds.resultName}>Version {version.number}{inUse ? ', in use' : ''}</p>
    <p className={ds.smallMuted}>{new Date(version.createdAt).toLocaleDateString()}{version.restoredFrom === null ? '' : ` · Copy of version ${version.restoredFrom}`}</p>
    <p className={ds.small}><UntrustedText value={version.summary} /></p>
  </div>{inUse ? null : <button type="button" className={ds.btnPlainSmall} aria-describedby={titleId} onClick={onRestore}>Use this version again</button>}</li>;
}

/** Ask before an earlier version is copied forward. */
function RestoreDialog({ appId, chosen, current, onDone, onClose }: { readonly appId: number; readonly chosen: number; readonly current: number; readonly onDone: (text: string) => void; readonly onClose: () => void }) {
  const refresh = useRefreshApps();
  const { pending, error, run } = useOnce();
  const restore = () => run(async () => {
    try {
      const detail = await restoreAppVersion(appId, chosen, current);
      onDone(`Version ${detail.version.number} is now in use. It is a copy of version ${chosen}.`);
    } finally { await refresh(); }
  });
  return <ConfirmDialog title={`Use version ${chosen} again?`} confirmLabel="Use this version again" pendingLabel="Restoring…" keepLabel={`Keep version ${current}`} pending={pending} error={error} onConfirm={() => void restore()} onClose={onClose}>
    <p>A copy of version {chosen} becomes the newest version. No version is removed.</p>
    <p>What you saved in the app stays as it is. An older version may not understand data that a newer one saved.</p>
  </ConfirmDialog>;
}

/** Every version, newest first, read when the fold is opened. */
export function AppVersions({ appId, current }: { readonly appId: number; readonly current: number }) {
  const [open, setOpen] = useState(false);
  /** The version in use is remembered with the choice, so a change since then is caught. */
  const [choice, setChoice] = useState<{ readonly chosen: number; readonly current: number }>();
  const [notice, setNotice] = useState('');
  const list = useAppVersions(appId, open);
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const more = async () => {
    const next = items.length;
    await list.fetchNextPage();
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-version-index="${next}"]`)?.focus());
  };
  return <details onToggle={(event) => setOpen(event.currentTarget.open)}><summary className={ds.foldSummary}>Versions</summary><div className={ds.moreBody}>
    <p role="status" className={notice ? ds.successText : ds.srOnly}>{notice}</p>
    {open && list.isPending ? <p>Loading versions…</p> : null}
    {list.error ? <LoadProblem what="The versions" error={list.error} onRetry={() => void (list.isFetchNextPageError ? more() : list.refetch())} /> : null}
    <ul className={ds.rowList}>{items.map((version, index) => <VersionRow key={version.number} version={version} index={index} inUse={version.number === current} onRestore={() => { setNotice(''); setChoice({ chosen: version.number, current }); }} />)}</ul>
    {list.hasNextPage && !list.isFetchNextPageError ? <div><button type="button" className={ds.btnPlain} disabled={list.isFetchingNextPage} onClick={() => void more()}>Load more</button></div> : null}
    {choice ? <RestoreDialog appId={appId} {...choice} onDone={(text) => { setNotice(text); setChoice(undefined); }} onClose={() => setChoice(undefined)} /> : null}
  </div></details>;
}
