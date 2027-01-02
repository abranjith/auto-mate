import type { ReactNode } from 'react';
import { describeReportedLibrary, formatDay, type LibraryNotice as Notice } from '@automate/core';
import { ds } from '../../design-system/tokens';

/**
 * What was reported about a saved task's added libraries since they were added.
 *
 * @param props.notice The last lookup's news, or null when there is none.
 * @param props.children What to do about a library that holds the task.
 * @returns A note, or nothing.
 * @example <LibraryNotice notice={detail.libraries} />
 */
export function LibraryNotice({ notice, children }: { readonly notice: Notice | null; readonly children?: ReactNode }) {
  if (!notice) return null;
  return <section aria-label="Library reports" className={notice.reported ? ds.noteDanger : ds.noteWarning}>
    {notice.reported ? <><p role="alert">{describeReportedLibrary(notice.reported)}</p>{children}</> : null}
    {notice.notes.map((note) => <p key={note}>{note}</p>)}
    <p className={ds.smallMuted}>Looked up on {formatDay(notice.checkedAt)}.</p>
  </section>;
}
