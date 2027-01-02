import { useRef, useState } from 'react';
import { AutoMateError, ERROR_CODES, askForAnotherWay, describeArtifactType, formatBytes, type ApprovalResponse, type RunIntentResponse, type VerificationReport as Report } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { CURRENT_STEP_ID } from '../shared/current-step';
import { RunSettings } from '../run-settings';
import { UntrustedText } from '../shared/untrusted-text';
import { useShowTechnical } from '../shared/use-technical-details';
import { AccessList } from './access-list';
import { AssumptionList } from './assumption-list';
import { IntentTechnicalDetails } from './intent-technical-details';
import { WarningCheck } from './warning-check';

type Intent = RunIntentResponse['intent'];
type Decision = 'approved' | 'cancelled';

export interface RunIntentPanelProps {
  readonly data: RunIntentResponse;
  /** Send the decision with the digest of exactly what is shown. */
  readonly onDecide: (decision: Decision, acknowledgedWarnings: boolean) => Promise<ApprovalResponse>;
  /** Told the words to start from when the person asks for another way, and null for any other answer. */
  readonly onAnotherWay?: (words: string | null) => void;
  /** The page is out of date: fetch the intent again. */
  readonly onStale: () => void;
  /** The check report, for the warnings and the technical details. */
  readonly report?: Report;
  readonly reportFailed?: boolean;
  readonly onRetryReport?: () => void;
  /** Why the person is being asked again, when they are. */
  readonly notice?: string;
}

/** The files the run is given. */
function Reads({ inputs }: { inputs: Intent['inputs'] }) {
  return <ul className={ds.lineList}>{inputs.map((input) => <li key={input.uploadId}><strong>{input.originalFilename}</strong> <span className={ds.textMuted}>{formatBytes(input.byteSize)}</span>{input.sheets.length ? <span className={ds.source}>Sheets: {input.sheets.join(', ')}</span> : null}</li>)}</ul>;
}

/** The files the script says it will write. */
function Makes({ outputs }: { outputs: Intent['outputs'] }) {
  return <ul className={ds.lineList}>{outputs.map((output) => <li key={output.filename}><strong><UntrustedText value={output.title} /></strong>{output.description ? <>: <UntrustedText value={output.description} /></> : null}<span className={ds.source}>{describeArtifactType(output.type)}, {output.filename}</span></li>)}</ul>;
}

/** The choices behind the run. A missing record is said to be missing, never shown as none. */
function Assumed({ intent }: { intent: Intent }) {
  const shown = intent.assumptions.filter(({ technical }) => !technical);
  return <div className={ds.stackTight}>
    {shown.length ? <AssumptionList assumptions={shown} /> : intent.assumptionsNote ? null : <p>Nothing needed to be assumed.</p>}
    {intent.assumptionsNote ? <p className={ds.smallMuted}>{intent.assumptionsNote}</p> : null}
  </div>;
}

/** What differs from when a saved task was accepted. */
function SavedTaskNotes({ reuse }: { reuse: NonNullable<Intent['reuse']> }) {
  const notes = [...reuse.compatibility.advisories, ...reuse.runtimeChanges];
  return notes.length ? <div className={ds.noteWarning}><p className={ds.warningText}>What is different this time</p><ul className={ds.bullets}>{notes.map((note) => <li key={note}>{note}</li>)}</ul></div> : null;
}

/** Send at most one decision at a time, and stay busy after a success: the run's status moves the page on. */
function useDecision({ onDecide, onStale, onAnotherWay }: Pick<RunIntentPanelProps, 'onDecide' | 'onStale' | 'onAnotherWay'>) {
  const sending = useRef(false);
  const [pending, setPending] = useState<Decision | null>(null);
  const [message, setMessage] = useState<string>();
  const decide = async (decision: Decision, acknowledged: boolean, anotherWay: string | null = null) => {
    if (sending.current) return;
    sending.current = true;
    onAnotherWay?.(anotherWay);
    setPending(decision); setMessage(undefined);
    try { await onDecide(decision, acknowledged); }
    catch (cause) {
      sending.current = false;
      setPending(null);
      setMessage(cause instanceof Error ? cause.message : 'The decision could not be saved.');
      if (cause instanceof AutoMateError && cause.code === ERROR_CODES.APPROVAL_INTENT_MISMATCH) onStale();
    }
  };
  return { decide, pending, message };
}

/**
 * The approval gate: what the run will read, what it will make, what
 * else on the computer or online it will use, its settings if it has any, and what was assumed, then its warnings and the caveats that are always true. Nothing
 * runs until a person chooses.
 */
export function RunIntentPanel({ data, onDecide, onStale, onAnotherWay, report, reportFailed = false, onRetryReport = () => undefined, notice }: RunIntentPanelProps) {
  const { intent } = data;
  const technical = useShowTechnical();
  const [acknowledged, setAcknowledged] = useState(false);
  const { decide, pending, message } = useDecision({ onDecide, onStale, onAnotherWay });
  // Saved code is not written again here, so there is no other way to ask for.
  const anotherWay = onAnotherWay && !intent.reuse && intent.access?.length ? askForAnotherWay(intent.access) : null;
  const unread = intent.advisoryCount > 0 && !acknowledged;
  return (
    <section className={ds.panel} aria-label="Review before running">
      <h2 id={CURRENT_STEP_ID} tabIndex={-1} className={ds.panelTitle}>Run this on your file?</h2>
      {notice ? <p role="status" className={ds.noteWarning}>{notice}</p> : null}
      {intent.summary ? <p className={ds.wrapText}><UntrustedText value={intent.summary} /></p> : null}
      {intent.reuse ? <p>This is your saved task <strong>{intent.reuse.templateName}</strong> (revision {intent.reuse.revisionNumber}).</p> : null}
      <div className={ds.lines}>
        <div className={ds.line}><h3 className={ds.fieldLabel}>What it will read</h3><Reads inputs={intent.inputs} /></div>
        <div className={ds.line}><h3 className={ds.fieldLabel}>What it will make</h3><Makes outputs={intent.outputs} /></div>
        <div className={ds.line}><h3 className={ds.fieldLabel}>What it will use</h3><AccessList access={intent.access} libraries={intent.libraries} /></div>
        {intent.settings?.length ? <div className={ds.line}><h3 className={ds.fieldLabel}>Settings for this run</h3><RunSettings settings={intent.settings} checked /></div> : null}
        <div className={ds.line}><h3 className={ds.fieldLabel}>What was assumed</h3><Assumed intent={intent} /></div>
      </div>
      {intent.reuse ? <SavedTaskNotes reuse={intent.reuse} /> : null}
      {intent.advisoryCount > 0 ? <WarningCheck count={intent.advisoryCount} report={report} failed={reportFailed} onRetry={onRetryReport} acknowledged={acknowledged} onAcknowledge={setAcknowledged} /> : null}
      <div className={ds.smallMuted}><h3 className={ds.fieldLabel}>Before you run it</h3><ul className={ds.caveatList} aria-label="Before you run it">{intent.caveats.map((caveat) => <li key={caveat}>{caveat}</li>)}</ul></div>
      {message ? <p className={ds.dangerText} role="alert">{message}</p> : null}
      <div className={ds.row}>
        <button type="button" className={ds.btnMain} disabled={pending !== null || unread} {...(unread ? { 'aria-describedby': 'why-not-yet' } : {})} onClick={() => void decide('approved', acknowledged)}>{pending === 'approved' ? 'Starting…' : 'Run it'}</button>
        <button type="button" className={ds.btnPlain} disabled={pending !== null} onClick={() => void decide('cancelled', acknowledged)}>{pending === 'cancelled' ? 'Cancelling…' : 'Cancel'}</button>
        {anotherWay === null ? null : <button type="button" className={ds.btnPlain} disabled={pending !== null} onClick={() => void decide('cancelled', acknowledged, anotherWay)}>Ask for another way</button>}
        {unread ? <span id="why-not-yet" className={ds.smallMuted}>To run it, first confirm you have read the {intent.advisoryCount === 1 ? 'warning' : 'warnings'}.</span> : null}
      </div>
      {technical ? <IntentTechnicalDetails intent={intent} report={report} /> : null}
    </section>
  );
}
