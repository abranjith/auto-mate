import { useState } from 'react';
import { describeMapLimit, type DisclosurePreviewResponse, type PreflightDecision } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { AppliedDefaultsList } from './applied-defaults-list';
import { DiagnosticsScopeControl } from './diagnostics-scope-control';
import { DisclosurePayloadView } from './disclosure-payload-view';
import { PreflightDecisions } from './preflight-decisions';
import { RecipientBadge } from './recipient-badge';
import { PROVIDER_NOTICE_ID, ProviderNotice, useProviderMissing } from '../setup/provider-notice';

/** Facts that need no answer, with what a requested map will not show. Nothing when there are none. */
function ThingsToKnow({ preview, request }: { readonly preview: DisclosurePreviewResponse; readonly request: string | undefined }) {
  const map = request === undefined ? null : describeMapLimit({ request, hasCoordinates: preview.hasCoordinates });
  const notices = [...(map ? [{ findingKey: 'map', text: map }] : []), ...preview.notices];
  if (notices.length === 0) return null;
  return <section><h3>Things to know</h3><ul className={ds.noteList}>{notices.map((notice) => <li className={ds.noteItem} key={notice.findingKey}>{notice.text}</li>)}</ul></section>;
}

/** What will leave this computer, the choices it needs, and the approval. Choices past the question limit are sent only when changed. `request` is the person's own words, when they have just written them. */
export function DisclosureReviewPanel({ preview, request, pending, error, initialDecisions, onDecisionsChange, onApprove, onRefresh, onCancel }: { preview: DisclosurePreviewResponse; request?: string; pending: boolean; error?: string; initialDecisions?: Readonly<Record<string, string>>; onDecisionsChange?: (decisions: Readonly<Record<string, string>>) => void; onApprove: (value: { diagnostics: boolean; decisions: readonly PreflightDecision[] }) => void; onRefresh: () => void; onCancel: () => void }) {
  const [diagnostics, setDiagnostics] = useState(true);
  const [decisions, setDecisions] = useState<Record<string, string>>({ ...initialDecisions });
  const choose = (key: string, value: string) => { const next = { ...decisions, [key]: value }; setDecisions(next); onDecisionsChange?.(next); };
  const missing = useProviderMissing();
  const complete = preview.required.every(({ findingKey }) => decisions[findingKey] !== undefined);
  const rows = preview.text.split('\n').filter((line) => line.startsWith('Rows:')).length;
  return <section className={ds.disclosurePanel} aria-label="Disclosure review"><h2>Review what will leave this machine</h2><p>{preview.byteSize.toLocaleString()} bytes describing {preview.uploadIds.length} file{preview.uploadIds.length === 1 ? '' : 's'} and {rows} table{rows === 1 ? '' : 's'}.</p><RecipientBadge provider={preview.provider} model={preview.model} /><DisclosurePayloadView text={preview.text} byteSize={preview.byteSize} />{preview.truncations.map((note) => <p className={ds.hint} key={note}>{note} was omitted to keep the description bounded.</p>)}<PreflightDecisions findings={preview.required} values={decisions} onChange={choose} /><ThingsToKnow preview={preview} request={request} /><AppliedDefaultsList defaults={preview.defaults} values={decisions} onChange={choose} /><DiagnosticsScopeControl checked={diagnostics} onChange={setDiagnostics} />{error ? <p role="alert" className={ds.statusDanger}>{error}</p> : null}<ProviderNotice /><div className={ds.row}><button className={ds.btnPrimary} type="button" disabled={!complete || pending || missing} {...(missing ? { 'aria-describedby': PROVIDER_NOTICE_ID } : {})} onClick={() => onApprove({ diagnostics, decisions: Object.entries(decisions).map(([findingKey, choice]) => ({ findingKey, choice })) })}>{pending ? 'Starting…' : 'Approve and start'}</button><button className={ds.btnGhost} type="button" onClick={onCancel}>Back</button>{error ? <button className={ds.btnGhost} type="button" onClick={onRefresh}>Refresh preview</button> : null}</div></section>;
}
