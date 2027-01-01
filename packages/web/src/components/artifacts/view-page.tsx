import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { ds } from '../../design-system/tokens';
import { UntrustedText } from '../shared/untrusted-text';

/** One file on a page of its own: the way back, its name, its facts, then the content (UX-051). */
export function ViewPage({ back, name, facts, action, children }: { back?: ReactNode; name: string; facts: ReactNode; action?: ReactNode; children: ReactNode }) {
  return <div className={ds.viewPage}>
    {back ? <div>{back}</div> : null}
    <div className={ds.resultRowHead}>
      <div><h1 className={ds.pageTitle}><UntrustedText value={name} /></h1><p className={ds.smallMuted}>{facts}</p></div>
      {action ? <div className={ds.row}>{action}</div> : null}
    </div>
    {children}
  </div>;
}

/** In place of a file that cannot be found or read: why, and where to look for it. */
export function ViewProblem({ message }: { message: string }) {
  return <div className={ds.viewPage}>
    <h1 className={ds.pageTitle}>This file can't be shown</h1>
    <p role="alert">{message}</p>
    <p><Link to="/history" className={ds.linkButton}>Go to History</Link></p>
  </div>;
}
