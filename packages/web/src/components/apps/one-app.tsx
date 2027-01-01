import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { AutoMateError, ERROR_CODES, type AppDetail } from '@automate/core';
import { useApp } from '../../api/mini-app-queries';
import { ds } from '../../design-system/tokens';
import { LoadProblem } from './load-problem';

/** Read the app in the address and show it, or say why it cannot be shown. An app already on screen stays there. */
export function OneApp({ id, children }: { readonly id: number; readonly children: (app: AppDetail) => ReactNode }) {
  const { data, error, refetch } = useApp(id);
  const gone = error instanceof AutoMateError && error.code === ERROR_CODES.MINI_APP_NOT_FOUND;
  if (gone || !Number.isInteger(id) || id < 1) return <div className={ds.section}><p>This app is no longer here. It may have been deleted.</p><p><Link to="/apps" className={ds.linkButton}>‹ Apps</Link></p></div>;
  if (data) return children(data);
  if (error) return <div className={ds.section}><LoadProblem what="This app" error={error} onRetry={() => void refetch()} /><p><Link to="/apps" className={ds.linkButton}>‹ Apps</Link></p></div>;
  return <p role="status" className={ds.smallMuted}>Loading the app…</p>;
}
