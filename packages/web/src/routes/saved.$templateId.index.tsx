import { useEffect, useRef, useState } from 'react';
import { Link, createFileRoute } from '@tanstack/react-router';
import { describeManualTime, type TemplateDetailResponse } from '@automate/core';
import { useTemplate, useTemplateRuns } from '../api/template-queries';
import { HistoryItem } from '../components/history/history-item';
import { DeleteSavedTask } from '../components/saved/delete-saved-task';
import { EditSavedTask } from '../components/saved/edit-saved-task';
import { RevisionList } from '../components/saved/restore-revision';
import { LibraryNotice } from '../components/libraries/library-notice';
import { Expects, Makes, MoreAboutSavedTask } from '../components/saved/saved-task-facts';
import { SettingList } from '../components/saved/setting-list';
import { ds } from '../design-system/tokens';

/** The name, what it is for, and the two things to do with it. **Edit** opens in place and takes the filled button. */
function Header({ template }: { template: TemplateDetailResponse['template'] }) {
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const edit = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  useEffect(() => { if (wasEditing.current && !editing) edit.current?.focus(); wasEditing.current = editing; }, [editing]);
  return <div className={ds.section}>
    <header className={ds.stackTight}><h1 className={ds.pageTitle}>{template.name}</h1><p className={ds.historyPrompt}>{template.description}</p>
      {template.manualMinutes === null ? null : <p className={ds.smallMuted}>By hand: {describeManualTime(template.manualMinutes)} (your estimate)</p>}</header>
    <div className={ds.row}><Link to="/saved/$templateId/run" params={{ templateId: String(template.id) }} className={editing ? ds.btnPlain : ds.btnMain}>Run with another file</Link>
      {editing ? null : <button ref={edit} type="button" className={ds.btnPlain} onClick={() => { setSaved(false); setEditing(true); }}>Edit</button>}
      <span role="status" className={ds.smallMuted}>{saved ? 'Changes saved.' : ''}</span></div>
    {editing ? <EditSavedTask template={template} onClose={(changed) => { setSaved(changed); setEditing(false); }} /> : null}
  </div>;
}

/** Every run made from this saved task, newest first. */
function Runs({ id }: { id: number }) {
  const runs = useTemplateRuns(id);
  const items = runs.data?.pages.flatMap((page) => page.items) ?? [];
  return <details><summary className={ds.foldSummary}>Runs</summary><div className={ds.moreBody}>
    {runs.isPending ? <p>Loading runs…</p> : items.length ? <ul className={ds.savedList}>{items.map((item) => <HistoryItem key={item.task.id} item={item} />)}</ul> : <p>No runs yet.</p>}
    {runs.hasNextPage ? <button type="button" className={ds.btnPlain} onClick={() => void runs.fetchNextPage()}>Load more</button> : null}
  </div></details>;
}

function SavedTaskDetail() {
  const { templateId } = Route.useParams(); const id = Number(templateId);
  const query = useTemplate(id);
  if (query.isPending) return <p className={ds.statusMuted}>Loading saved task…</p>;
  if (query.isError || !query.data) return <p className={ds.statusDanger}>This saved task is no longer here.</p>;
  const { template, currentRevision: revision, revisions, libraries } = query.data;
  return <div className={ds.savedPage}>
    <p><Link to="/saved" className={ds.historyLink}>‹ Saved tasks</Link></p>
    <Header key={template.id} template={template} />
    <LibraryNotice notice={libraries}><p>Choose <strong>Run with another file</strong>, then <strong>Repair with AI</strong>, to use another library.</p></LibraryNotice>
    <div className={ds.lines}>
      {revision.settings.length ? <div className={ds.line}><h2 className={ds.subheading}>What you can change</h2><SettingList settings={revision.settings} /></div> : null}
      <div className={ds.line}><h2 className={ds.subheading}>What it expects</h2><Expects inputs={revision.inputs} /></div>
      <div className={ds.line}><h2 className={ds.subheading}>What it makes</h2><Makes outputs={revision.declaredOutputs} /></div>
      {template.description === template.request ? null : <div className={ds.line}><h2 className={ds.subheading}>What you originally asked</h2><p className={ds.historyPrompt}>{template.request}</p></div>}
    </div>
    <div className={ds.stackTight}>
      <details><summary className={ds.foldSummary}>Revisions ({revisions.length})</summary><div className={ds.moreBody}><RevisionList templateId={id} revisions={revisions} /></div></details>
      <Runs id={id} />
      <MoreAboutSavedTask revision={revision} />
    </div>
    <DeleteSavedTask id={id} name={template.name} revisions={revisions.length} />
  </div>;
}
export const Route = createFileRoute('/saved/$templateId/')({ component: SavedTaskDetail });
