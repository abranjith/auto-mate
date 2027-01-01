import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { SAVED_TASK_KEEPS, toManualMinutes } from '@automate/core';
import { getSavePreview, saveExecution } from '../../api/template-queries';
import { ds } from '../../design-system/tokens';
import { SettingList } from './setting-list';
import { ManualTimeField, type ManualTimeAnswer } from './manual-time-field';

/** Save a person-accepted run after showing its retained metadata. */
export function SaveTaskDialog({ executionId }: { executionId: number }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [newTask, setNewTask] = useState(false);
  const [byHand, setByHand] = useState<ManualTimeAnswer>({ text: '', unit: 'minutes' });
  const [timeProblem, setTimeProblem] = useState<string>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const navigate = useNavigate();
  const client = useQueryClient();
  const preview = useQuery({ queryKey: ['save-preview', executionId], queryFn: () => getSavePreview(executionId) });
  useEffect(() => { if (open) field.current?.focus(); }, [open]);
  const close = () => { setOpen(false); setError(undefined); trigger.current?.focus(); };
  const save = async () => {
    if (busy.current || !preview.data?.saveable) return;
    const target = newTask ? null : preview.data.promoteTarget;
    // The estimate belongs to a new saved task; a revision does not ask for it.
    const time = target ? { ok: true as const, minutes: null } : toManualMinutes(byHand.text, byHand.unit);
    if (!time.ok) { setTimeProblem(time.problem); document.getElementById('manual-time')?.focus(); return; }
    busy.current = true; setPending(true); setError(undefined);
    try {
      const result = await saveExecution(executionId, { name: name.trim() || preview.data.defaultName, ...(target ? { templateId: target.templateId } : {}), ...(time.minutes === null ? {} : { manualMinutes: time.minutes }) });
      await client.invalidateQueries({ queryKey: ['templates'] });
      await client.invalidateQueries({ queryKey: ['save-preview', executionId] });
      await navigate({ to: '/saved/$templateId', params: { templateId: String(result.template.id) } });
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The task could not be saved.'); busy.current = false; setPending(false); }
  };
  if (preview.data?.alreadySaved) return <p>Saved as <Link to="/saved/$templateId" params={{ templateId: String(preview.data.alreadySaved.templateId) }}>{preview.data.alreadySaved.name}</Link> (revision {preview.data.alreadySaved.revisionNumber}).</p>;
  if (preview.data && !preview.data.saveable) return <p className={ds.hint}>{preview.data.reason}</p>;
  return <div className={ds.section}><div><button ref={trigger} type="button" className={open ? ds.btnPlain : ds.btnMain} disabled={preview.isPending} onClick={() => { setName(preview.data?.defaultName ?? ''); setOpen(true); }}>Save this task</button></div>
    {open && preview.data ? <div role="dialog" aria-modal="true" aria-label="Save this task" className={ds.section} onKeyDown={(event) => { if (event.key === 'Escape') close(); }}>
      <h3 className={ds.subheading}>Save this task</h3>
      <label className={ds.field}>Name<input ref={field} className={ds.input} value={name} maxLength={120} onChange={(event) => setName(event.target.value)} /></label>
      <h4 className={ds.fieldLabel}>What will be kept</h4>
      <ul className={ds.noteList}>{preview.data.keeps.inputs.map((input, index) => <li key={index}>{input.label} ({input.format}){input.sheets.length ? ` · sheets: ${input.sheets.join(', ')}` : ''}{input.requiredColumns.length ? ` · required columns: ${input.requiredColumns.join(', ')}` : ''}</li>)}</ul>
      <p>{preview.data.keeps.ruleCount} remembered choices · {preview.data.keeps.noteCount} notes</p>
      {preview.data.keeps.settings.length ? <><h4 className={ds.fieldLabel}>Settings you can change next time</h4><SettingList settings={preview.data.keeps.settings} /></> : null}
      <p className={ds.keepsNote}>{SAVED_TASK_KEEPS}</p>
      {preview.data.promoteTarget && !newTask && preview.data.lostSettings.length ? <p className={ds.noteWarning}>The new version no longer has these settings: {preview.data.lostSettings.join(', ')}.</p> : null}
      {preview.data.readsWallClock.length ? <p className={ds.statusDanger}>This code reads the computer clock at {preview.data.readsWallClock.map((item) => `${item.path}:${item.line}`).join(', ')}. Choosing an as-of date may not control that read.</p> : null}
      {preview.data.promoteTarget ? <label className={ds.checkboxRow}><input type="checkbox" checked={newTask} onChange={(event) => setNewTask(event.target.checked)} /> Save as a new saved task</label> : null}
      {preview.data.promoteTarget && !newTask ? null : <ManualTimeField value={byHand} problem={timeProblem} onChange={(value) => { setByHand(value); setTimeProblem(undefined); }} />}
      {error ? <p role="alert" className={ds.statusDanger}>{error}</p> : null}
      <div className={ds.row}><button type="button" className={ds.btnMain} disabled={pending || !name.trim()} onClick={() => void save()}>{pending ? 'Saving…' : preview.data.promoteTarget && !newTask ? `Save as revision ${preview.data.promoteTarget.nextRevisionNumber} of '${preview.data.promoteTarget.name}'` : 'Save task'}</button><button type="button" className={ds.btnPlain} onClick={close}>Cancel</button></div>
    </div> : null}</div>;
}
