import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, createFileRoute, useNavigate } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { ERROR_CODES, describeSavedStart, renderMappingInstructions, type LibraryNotice as LibraryNews, type RepairMapping, type SavedStart, type TemplateDetailResponse, type UploadResponse } from '@automate/core';
import { getCompatibility, startTemplateRepair, startTemplateRun, useTemplate } from '../api/template-queries';
import { SlotComposer } from '../components/saved/slot-composer';
import { AsOfField } from '../components/saved/as-of-field';
import { CompatibilityReport } from '../components/saved/compatibility-report';
import { MappingForm, choicesOf, initialMapping, withChoices } from '../components/saved/mapping-form';
import { InstructionPreview } from '../components/saved/instruction-preview';
import { AccessList } from '../components/verification/access-list';
import { RepairReview } from '../components/saved/repair-review';
import { SettingsForm } from '../components/saved/settings-form';
import { carryOver, readDraft, type SettingsDraft } from '../components/saved/settings-draft';
import { LibraryNotice } from '../components/libraries/library-notice';
import { ds } from '../design-system/tokens';

const NO_MAPPING: RepairMapping = { columns: [], sheets: [], decisions: [], note: null };

/** The files put in each slot, and whether every slot has one. */
function useSlots(inputCount: number) {
  const [slots, setSlots] = useState<(UploadResponse | null)[]>([]);
  const uploadIds = useMemo(() => slots.slice(0, inputCount).map((slot) => slot?.upload.id ?? 0), [slots, inputCount]);
  const ready = inputCount > 0 && uploadIds.length === inputCount && uploadIds.every((uploadId) => uploadId > 0);
  const setSlot = (position: number, upload: UploadResponse | null) => setSlots((current) => { if (current[position]?.upload.id === upload?.upload.id) return current; const next = [...current]; next[position] = upload; return next; });
  return { slots, uploadIds, ready, setSlot };
}

/** Start the saved code once, and recover when the fit check or the saved task changed in the meantime. */
function useStart(id: number, reload: { compatibility: () => void; template: () => Promise<TemplateDetailResponse | undefined> }) {
  const navigate = useNavigate();
  const [draft, setDraft] = useState<SettingsDraft>({});
  const [reset, setReset] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  /** Blocks a second Start before the first click's re-render disables the button. */
  const starting = useRef(false);
  /** Load the newest revision and its fit check, and keep what was entered when it is still allowed. */
  const catchUp = async () => {
    const settings = (await reload.template())?.currentRevision.settings;
    if (settings) { const carried = carryOver(settings, draft); setDraft(carried.draft); setReset(carried.reset); }
    reload.compatibility();
  };
  const start = async (request: Parameters<typeof startTemplateRun>[1]) => {
    if (starting.current) return;
    starting.current = true; setPending(true); setError(undefined); setReset(false);
    try {
      const created = await startTemplateRun(id, request);
      await navigate({ to: '/tasks/$taskId', params: { taskId: String(created.task.id) } });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The saved task could not start.');
      if ((cause as { code?: string }).code === ERROR_CODES.COMPATIBILITY_STALE) await catchUp();
      // The report arrived after this page was opened. The new data shows it, with what to do.
      if ((cause as { code?: string }).code === ERROR_CODES.LIBRARY_REPORTED) await reload.template();
      starting.current = false;
    } finally { setPending(false); }
  };
  return { draft, setDraft: (next: SettingsDraft) => { setReset(false); setDraft(next); }, reset, pending, error, start, catchUp };
}

/** The end of the panel: what the code uses, what happens next, **Start**, and why it cannot start yet. */
function StartRow({ saved, notice, pending, blocked, onStart, onRepair }: { saved: SavedStart | null; notice: LibraryNews | null; pending: boolean; blocked: boolean; onStart: () => void; onRepair: () => void }) {
  if (notice?.reported) return <LibraryNotice notice={notice}><button type="button" className={ds.btnMain} onClick={onRepair}>Repair with AI</button></LibraryNotice>;
  return <>{saved?.access || saved?.libraries ? <div className={ds.stackTight}><h2 className={ds.fieldLabel}>What it will use</h2><AccessList access={saved.access} libraries={saved.libraries} /></div> : null}
    <LibraryNotice notice={notice} />
    {saved ? <p className={ds.smallMuted}>{describeSavedStart(saved)}</p> : null}
    <div className={ds.row}><button type="button" className={ds.btnMain} disabled={pending || blocked} {...(blocked ? { 'aria-describedby': 'why-not-start' } : {})} onClick={onStart}>{pending ? 'Starting…' : 'Start'}</button>
      <button type="button" className={ds.btnPlain} onClick={onRepair}>Repair with AI instead</button>
      {blocked ? <span id="why-not-start" className={ds.smallMuted}>To start, first fix the settings above.</span> : null}</div></>;
}

/** One saved task and a new file: check that it fits, change its settings if needed, and start. */
function RunForm({ id, detail, refetch }: { id: number; detail: TemplateDetailResponse; refetch: () => Promise<TemplateDetailResponse | undefined> }) {
  const navigate = useNavigate();
  const revision = detail.currentRevision;
  const { slots, uploadIds, ready, setSlot } = useSlots(revision.inputs.length);
  const [date, setDate] = useState<string | null>(null);
  const [mapping, setMapping] = useState<RepairMapping>(NO_MAPPING);
  const [review, setReview] = useState(false);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const compatibility = useQuery({ queryKey: ['compatibility', id, uploadIds.join(','), date, zone], queryFn: () => getCompatibility(id, uploadIds, date ?? undefined, zone), enabled: ready });
  const run = useStart(id, { compatibility: () => void compatibility.refetch(), template: refetch });
  const checked = ready ? compatibility.data : undefined;
  useEffect(() => { if (checked) setMapping(initialMapping(checked.report)); }, [checked?.digest]);
  // The check and this page load separately, so one of them can know a newer revision than the other.
  const outdated = checked !== undefined && checked.report.revisionNumber !== revision.number;
  useEffect(() => { if (outdated) void run.catchUp(); }, [outdated, checked?.digest]);
  const contract = { version: 1 as const, inputs: revision.inputs, rules: revision.rules, notes: revision.notes };
  const { values, problems } = readDraft(revision.settings, run.draft);
  const start = () => { if (checked && values) void run.start({ uploadIds, compatibilityDigest: checked.digest, asOf: checked.asOf, ...(revision.settings.length ? { settings: values } : {}) }); };
  const repair = async (consent: { consentId: number; payloadDigest: string }) => {
    const created = await startTemplateRepair(id, { uploadIds, mapping, consent, ...(date ? { asOfDate: date } : {}), timeZone: zone });
    await navigate({ to: '/tasks/$taskId', params: { taskId: String(created.task.id) } });
  };
  const repairing = checked?.report.status === 'incompatible' || review;
  return <><section className={review ? ds.section : ds.panel} aria-label="Your new file">
    {revision.inputs.map((input) => <SlotComposer key={input.position} position={input.position} label={input.label} format={input.format} onChange={(upload) => setSlot(input.position, upload)} />)}
    {!ready ? <p className={ds.smallMuted}>Choose and analyze a file for every slot to see the fit check.</p> : compatibility.isPending ? <p role="status">Checking the files…</p> : compatibility.isError ? <p role="alert" className={ds.dangerText}>{compatibility.error.message}</p> : null}
    {checked ? <CompatibilityReport report={checked.report} /> : null}
    {checked && !repairing && !outdated && revision.settings.length ? <SettingsForm settings={revision.settings} draft={run.draft} problems={problems} onChange={run.setDraft} /> : null}
    {run.reset ? <p role="status" className={ds.noteWarning}>The saved task changed, so a setting you entered is back at its usual value.</p> : null}
    <AsOfField date={date} onChange={setDate} zone={zone} />
    {run.error ? <p role="alert" className={ds.dangerText}>{run.error}</p> : null}
    {checked && !repairing && !outdated ? <StartRow saved={checked.start} notice={detail.libraries} pending={run.pending} blocked={values === null} onStart={start} onRepair={() => setReview(true)} /> : null}
    {checked && repairing ? <><MappingForm report={checked.report} uploads={slots} value={mapping} onChange={setMapping} /><InstructionPreview mapping={mapping} contract={contract} />
      {review ? null : <div><button type="button" className={ds.btnMain} onClick={() => setReview(true)}>Continue to review</button></div>}</> : null}
  </section>
    {checked && review ? <RepairReview uploadIds={uploadIds} instructions={renderMappingInstructions(mapping, contract)} decisions={choicesOf(mapping)} onDecisionsChange={(choices) => setMapping((current) => withChoices(current, choices))} onApproved={repair} onCancel={() => setReview(false)} /> : null}</>;
}

function SavedRun() {
  const { templateId } = Route.useParams(); const id = Number(templateId);
  const template = useTemplate(id);
  if (template.isPending) return <p className={ds.statusMuted}>Loading saved task…</p>;
  if (!template.data) return <p className={ds.statusDanger}>This saved task is no longer here.</p>;
  return <div className={ds.savedPage}>
    <header className={ds.stackTight}><p><Link to="/saved/$templateId" params={{ templateId }} className={ds.historyLink}>‹ {template.data.template.name}</Link></p><h1 className={ds.pageTitle}>Run with another file</h1></header>
    <RunForm id={id} detail={template.data} refetch={async () => (await template.refetch()).data} />
  </div>;
}
export const Route = createFileRoute('/saved/$templateId/run')({ component: SavedRun });
