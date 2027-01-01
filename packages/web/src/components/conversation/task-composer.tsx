import { useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { AutoMateError, ERROR_CODES, type CreateTaskRequest, type DisclosurePreviewResponse, type PreflightDecision } from '@automate/core';
import { refreshConnection } from '../../api/connection-queries';
import { getDisclosurePreview, grantDisclosureConsent } from '../../api/disclosure-queries';
import { useCreateTask } from '../../api/task-queries';
import { ds } from '../../design-system/tokens';
import { DisclosureReviewPanel } from '../disclosure/disclosure-review-panel';
import { FileDropZone } from '../ingestion/file-drop-zone';
import { UploadList } from '../ingestion/upload-list';
import { PROVIDER_NOTICE_ID, ProviderNotice, useProviderMissing } from '../setup/provider-notice';
import { ExampleRequests } from './example-requests';
import { useTaskDraft, type TaskDraft } from './task-draft';

const MAX_PROMPT_CHARS = 8000;
const COUNTER_FROM_CHARS = 7600;
const NO_FILE_NOTE_ID = 'no-file-note';

function errorMessage(error: unknown): string {
  if (error instanceof AutoMateError && error.code === ERROR_CODES.EXECUTION_LIMIT_REACHED) return 'Another task is already running. Wait for it to finish, or cancel it.';
  if (error instanceof AutoMateError) return error.message;
  return 'The task could not be started. Try again.';
}

/** Send the draft: review what leaves this computer first when there are files, then start the task. */
function useSubmission(draft: TaskDraft) {
  const [preview, setPreview] = useState<DisclosurePreviewResponse>();
  const [previewPending, setPreviewPending] = useState(false);
  const [gateError, setGateError] = useState<string>();
  const submitting = useRef(false);
  const mutation = useCreateTask();
  const navigate = useNavigate();
  const client = useQueryClient();
  const { attachments } = draft;
  const start = (body: Omit<CreateTaskRequest, 'prompt' | 'timeZone'>): void => mutation.mutate(
    { prompt: draft.prompt.trim(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...body, ...(draft.sampleId ? { sampleId: draft.sampleId } : {}) },
    {
      onSuccess: ({ task }) => { draft.clear(); void client.invalidateQueries({ queryKey: ['setup'] }); void navigate({ to: '/tasks/$taskId', params: { taskId: String(task.id) } }); },
      onError: (error) => { submitting.current = false; if (error.code === ERROR_CODES.AGENT_AUTH_UNAVAILABLE) void refreshConnection(client); },
    },
  );
  const loadPreview = async (): Promise<void> => {
    setPreviewPending(true);
    setGateError(undefined);
    try { setPreview(await getDisclosurePreview(attachments.uploadIds)); }
    catch (error) { setGateError(errorMessage(error)); }
    finally { setPreviewPending(false); }
  };
  const submit = (): void => {
    if (draft.prompt.trim() === '' || mutation.isPending || submitting.current || attachments.busy) return;
    if (attachments.uploadIds.length > 0) { void loadPreview(); return; }
    submitting.current = true;
    start({});
  };
  const approve = async ({ diagnostics, decisions }: { diagnostics: boolean; decisions: readonly PreflightDecision[] }): Promise<void> => {
    if (!preview || submitting.current) return;
    submitting.current = true;
    setGateError(undefined);
    try {
      const consent = await grantDisclosureConsent({ uploadIds: preview.uploadIds, payloadDigest: preview.digest, scopeDiagnostics: diagnostics });
      start({ uploadIds: preview.uploadIds, disclosureAck: { consentId: consent.id, payloadDigest: consent.payloadDigest }, preflightDecisions: [...decisions] });
    } catch (error) { submitting.current = false; setGateError(errorMessage(error)); }
  };
  const close = (): void => { setPreview(undefined); setGateError(undefined); };
  return { preview, previewPending, starting: mutation.isPending, error: gateError ?? (mutation.isError ? errorMessage(mutation.error) : undefined), submitting, submit, approve, loadPreview, close };
}

/** The file area, with what is possible without one (UX-028). */
function Files({ draft, disabled }: { readonly draft: TaskDraft; readonly disabled: boolean }) {
  const { attachments } = draft;
  return <div className={ds.fieldGroup}>
    <FileDropZone existingCount={attachments.items.length} onAccept={attachments.add} disabled={disabled} />
    <UploadList items={attachments.items} onRemove={attachments.remove} onRetry={attachments.retry} />
    {attachments.items.length === 0 ? <p className={ds.small}><span id={NO_FILE_NOTE_ID}>Without a file, Auto-Mate can answer in words or make a small app, but can&apos;t make a file. Attach a CSV or Excel file to get a table, chart, or report.</span> <Link className={ds.linkButton} to="/setup" search={{ step: 'sample' }}>No file handy? Try a sample</Link></p> : null}
  </div>;
}

/**
 * Plain-language task entry: the file first, then ideas that fit it, then the
 * request (UX-026). What leaves this computer is reviewed before the task starts.
 *
 * @param props.notice A note to show under the title, before the form.
 * @returns The form, or the review once there is something to approve.
 * @example <TaskComposer notice={<FirstUseNotice />} />
 */
export function TaskComposer({ notice }: { readonly notice?: ReactNode }) {
  const draft = useTaskDraft();
  const task = useSubmission(draft);
  const missing = useProviderMissing();
  const { attachments, prompt } = draft;
  const withFile = attachments.items.length > 0;
  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); if (!missing) task.submit(); } };
  if (task.preview) return <DisclosureReviewPanel preview={task.preview} request={prompt} pending={task.starting || task.submitting.current} error={task.error} onApprove={(value) => void task.approve(value)} onRefresh={() => void task.loadPreview()} onCancel={task.close} />;
  const label = task.starting ? 'Starting…' : task.previewPending ? 'Preparing review…' : withFile ? 'Continue' : 'Start task';
  return <>
    <ProviderNotice primary>{"New tasks can't start until one is. What you type here is kept while you set it up."}</ProviderNotice>
    {missing ? null : notice}
    <form className={ds.section} onSubmit={(event: FormEvent) => { event.preventDefault(); if (!missing) task.submit(); }}>
      <Files draft={draft} disabled={task.starting} />
      <ExampleRequests />
      <div className={ds.fieldGroup}>
        <label className={ds.fieldLabel} htmlFor="task-prompt">What would you like Auto-Mate to do?</label>
        <textarea id="task-prompt" aria-describedby={withFile ? undefined : NO_FILE_NOTE_ID} className={ds.fieldArea} rows={6} maxLength={MAX_PROMPT_CHARS} value={prompt} onChange={(event) => draft.setPrompt(event.target.value)} onKeyDown={keyDown} placeholder="Describe the result you want in plain language…" />
        {prompt.length >= COUNTER_FROM_CHARS ? <span className={ds.counter}>{prompt.length} / {MAX_PROMPT_CHARS}</span> : null}
      </div>
      {task.error ? <p className={ds.dangerText} role="alert">{task.error}</p> : null}
      <div className={ds.row}>
        <button className={missing ? ds.btnPlain : ds.btnMain} type="submit" disabled={missing || !prompt.trim() || task.starting || attachments.busy || task.previewPending} aria-describedby={missing ? PROVIDER_NOTICE_ID : 'start-note'}>{label}</button>
        <span id="start-note" className={ds.smallMuted}>{attachments.busy ? 'Waiting for files to finish…' : !prompt.trim() ? 'Say what you want first.' : 'Or press Ctrl or Cmd + Enter'}</span>
      </div>
    </form>
  </>;
}
