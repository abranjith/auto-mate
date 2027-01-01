import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { TEMPLATE_DESCRIPTION_MAX_CHARS, TEMPLATE_NAME_MAX_CHARS, manualTimeInput, toManualMinutes, type TemplateDetailResponse, type UpdateTemplateRequest } from '@automate/core';
import { updateTemplate } from '../../api/template-queries';
import { ds } from '../../design-system/tokens';
import { useOnce } from '../shared/use-once';
import { ManualTimeField, type ManualTimeAnswer } from './manual-time-field';

type Template = TemplateDetailResponse['template'];
interface Typed { readonly name: string; readonly description: string; readonly byHand: ManualTimeAnswer }
interface Problems { readonly name?: string; readonly description?: string; readonly byHand?: string }

/** Read the form: what to send, holding only what the person changed, or what is wrong beside each field. */
function readForm(template: Template, typed: Typed): { readonly request: UpdateTemplateRequest; readonly problems: Problems } {
  const name = typed.name.trim(), time = toManualMinutes(typed.byHand.text, typed.byHand.unit);
  const describes = typed.description !== template.description;
  return {
    request: {
      ...(name === template.name ? {} : { name }),
      ...(describes ? { description: typed.description.trim() || null } : {}),
      ...(time.ok && time.minutes !== template.manualMinutes ? { manualMinutes: time.minutes } : {}),
    },
    problems: {
      ...(name ? {} : { name: 'Give the saved task a name.' }),
      ...(describes && typed.description.trim().length > TEMPLATE_DESCRIPTION_MAX_CHARS ? { description: `Use at most ${TEMPLATE_DESCRIPTION_MAX_CHARS.toLocaleString('en-US')} characters.` } : {}),
      ...(time.ok ? {} : { byHand: time.problem }),
    },
  };
}

const FIELD_IDS = { name: 'saved-name', description: 'saved-description', byHand: 'manual-time' } as const;

/** Change how a saved task is described. It sends only what changed, and keeps what was typed when saving fails. */
export function EditSavedTask({ template, onClose }: { template: Template; onClose: (saved: boolean) => void }) {
  const [typed, setTyped] = useState<Typed>({ name: template.name, description: template.description, byHand: manualTimeInput(template.manualMinutes) });
  const [problems, setProblems] = useState<Problems>({});
  const first = useRef<HTMLInputElement>(null);
  const client = useQueryClient();
  const { pending, error, run } = useOnce();
  useEffect(() => first.current?.focus(), []);
  const change = (next: Partial<Typed>) => { setTyped((current) => ({ ...current, ...next })); setProblems((current) => ({ ...current, ...Object.fromEntries(Object.keys(next).map((key) => [key, undefined])) })); };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const { request, problems: found } = readForm(template, typed);
    setProblems(found);
    const wrong = (['name', 'description', 'byHand'] as const).find((key) => found[key]);
    if (wrong) { document.getElementById(FIELD_IDS[wrong])?.focus(); return; }
    if (!Object.keys(request).length) { onClose(false); return; }
    void run(async () => {
      client.setQueryData(['template', template.id], await updateTemplate(template.id, request));
      for (const key of ['templates', 'home']) void client.invalidateQueries({ queryKey: [key] });
      onClose(true);
    });
  };
  return <section className={ds.panel} aria-labelledby="edit-saved-title"><h2 id="edit-saved-title" className={ds.panelTitle}>Edit</h2>
    <form className={ds.section} noValidate onSubmit={submit}>
      <div className={ds.fieldGroup}><label htmlFor={FIELD_IDS.name} className={ds.fieldLabel}>Name</label>
        <input id={FIELD_IDS.name} ref={first} className={ds.fieldInput} value={typed.name} maxLength={TEMPLATE_NAME_MAX_CHARS} aria-invalid={!!problems.name} {...(problems.name ? { 'aria-describedby': 'saved-name-problem' } : {})} onChange={(event) => change({ name: event.target.value })} />
        {problems.name ? <p id="saved-name-problem" role="alert" className={ds.dangerText}>{problems.name}</p> : null}</div>
      <div className={ds.fieldGroup}><label htmlFor={FIELD_IDS.description} className={ds.fieldLabel}>Description</label>
        <textarea id={FIELD_IDS.description} className={ds.fieldArea} value={typed.description} aria-invalid={!!problems.description} aria-describedby={problems.description ? 'saved-description-problem saved-description-hint' : 'saved-description-hint'} onChange={(event) => change({ description: event.target.value })} />
        {problems.description ? <p id="saved-description-problem" role="alert" className={ds.dangerText}>{problems.description}</p> : null}
        <p id="saved-description-hint" className={ds.smallMuted}>Leave it blank to show what you originally asked.</p></div>
      <ManualTimeField value={typed.byHand} problem={problems.byHand} onChange={(byHand) => change({ byHand })} />
      <p className={ds.smallMuted}>This changes how the saved task is described, not what it does.</p>
      {error ? <p role="alert" className={ds.dangerText}>{error}</p> : null}
      <div className={ds.row}><button type="submit" className={ds.btnMain} disabled={pending}>{pending ? 'Saving…' : 'Save changes'}</button><button type="button" className={ds.btnPlain} disabled={pending} onClick={() => onClose(false)}>Cancel</button></div>
    </form>
  </section>;
}
