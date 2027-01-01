import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AutoMateError, ERROR_CODES, type TemplateDetailResponse } from '@automate/core';
import { getExecution } from '../../api/task-queries';
import { getTemplateRevision, restoreRevision } from '../../api/template-queries';
import { ds } from '../../design-system/tokens';
import { CodeFileView } from '../generation/code-file-view';
import { ConfirmDialog } from '../shared/confirm-dialog';
import { UntrustedText } from '../shared/untrusted-text';
import { useOnce } from '../shared/use-once';

type Revision = TemplateDetailResponse['revisions'][number];
/** What the person was looking at when they chose, so a change since then is caught. */
interface Choice { readonly revision: Revision; readonly currentNumber: number }

/** A revision's code, fetched only when it is opened. */
function RevisionCode({ id }: { id: number }) {
  const [open, setOpen] = useState(false);
  const query = useQuery({ queryKey: ['template-revision', id], queryFn: () => getTemplateRevision(id), enabled: open });
  return <details onToggle={(event) => setOpen(event.currentTarget.open)}><summary className={ds.foldSummary}>Show the code</summary>
    {open && query.isPending ? <p>Loading code…</p> : null}
    {open && query.isError ? <p className={ds.statusDanger}>The code could not be loaded.</p> : null}
    {open && query.data ? query.data.files.map((file) => <CodeFileView key={file.path} file={file} />) : null}
  </details>;
}

function SourceRunLink({ executionId }: { executionId: number }) {
  const query = useQuery({ queryKey: ['execution', executionId], queryFn: () => getExecution(executionId) });
  return query.data ? <Link to="/tasks/$taskId/runs/$executionId" params={{ taskId: String(query.data.taskId), executionId: String(executionId) }} className={ds.historyLink}>See the run it came from</Link> : null;
}

/** Where a revision came from: an earlier revision, a run, or a run that is gone. */
function Origin({ revision }: { revision: Revision }) {
  if (revision.restoredFromRevisionNumber !== null) return <>Restored from revision {revision.restoredFromRevisionNumber}</>;
  return revision.sourceExecutionId === null ? <>From a task since deleted</> : <SourceRunLink executionId={revision.sourceExecutionId} />;
}

function RevisionRow({ revision, inUse, onRestore }: { revision: Revision; inUse: boolean; onRestore: () => void }) {
  const titleId = `revision-${revision.id}`;
  return <li className={ds.revisionRow}><div className={ds.stackTight}>
    <p id={titleId} className={ds.resultName}>Revision {revision.number}{inUse ? ', in use' : ''}</p>
    <p className={ds.smallMuted}>{new Date(revision.createdAt).toLocaleDateString()} · <Origin revision={revision} /></p>
    {revision.note ? <p className={ds.small}><UntrustedText value={revision.note} /></p> : null}
    <RevisionCode id={revision.id} />
  </div>{inUse ? null : <button type="button" className={ds.btnPlainSmall} aria-describedby={titleId} onClick={onRestore}>Use this revision again</button>}</li>;
}

/** Every revision, newest first. An older one can be used again, which adds a copy and removes nothing. */
export function RevisionList({ templateId, revisions }: { templateId: number; revisions: readonly Revision[] }) {
  const [choice, setChoice] = useState<Choice>();
  const [notice, setNotice] = useState<{ readonly text: string; readonly failed: boolean }>();
  const client = useQueryClient();
  const { pending, error, run } = useOnce();
  const currentNumber = revisions[0]?.number ?? 0;
  const restore = ({ revision, currentNumber: seen }: Choice) => run(async () => {
    try {
      const detail = await restoreRevision(templateId, revision.id, seen);
      client.setQueryData(['template', templateId], detail);
      client.removeQueries({ queryKey: ['compatibility', templateId] });
      for (const key of ['templates', 'home']) void client.invalidateQueries({ queryKey: [key] });
      setNotice({ text: `Revision ${detail.currentRevision.number} is now in use. It is a copy of revision ${revision.number}.`, failed: false });
    } catch (cause) {
      if (!(cause instanceof AutoMateError && cause.code === ERROR_CODES.TEMPLATE_CHANGED)) throw cause;
      setNotice({ text: cause.message, failed: true });
      void client.invalidateQueries({ queryKey: ['template', templateId] });
    }
    setChoice(undefined);
  });
  return <><p role="status" className={notice ? ds.successText : ds.srOnly}>{notice && !notice.failed ? notice.text : ''}</p>
    {notice?.failed ? <p role="alert" className={ds.dangerText}>{notice.text}</p> : null}
    <ul className={ds.rowList}>{revisions.map((revision) => <RevisionRow key={revision.id} revision={revision} inUse={revision.number === currentNumber} onRestore={() => { setNotice(undefined); setChoice({ revision, currentNumber }); }} />)}</ul>
    {choice ? <ConfirmDialog title={`Use revision ${choice.revision.number} again?`} confirmLabel="Use this revision again" pendingLabel="Restoring…" keepLabel={`Keep revision ${choice.currentNumber}`} pending={pending} error={error} onConfirm={() => void restore(choice)} onClose={() => setChoice(undefined)}>
      <p>A copy of revision {choice.revision.number} becomes the newest revision, and your next runs use it. Nothing is removed.</p>
    </ConfirmDialog> : null}</>;
}
