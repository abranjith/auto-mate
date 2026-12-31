import { useRef, useState, type FormEvent } from 'react';
import { MAX_REVIEW_FEEDBACK_CHARS, feedbackProblem, type ReviewResponse } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { Link } from '@tanstack/react-router';
import { ProviderNotice } from '../setup/provider-notice';

/**
 * The review: finishing is not the same as being right. **Yes** completes
 * the run; **No — here's what's wrong** starts a new attempt that is told
 * what to fix. The rejected run stays readable.
 */
export function ReviewPanel({ onReview, onRetried, savedCode = false, taskId, executionId }: { onReview: (verdict: 'accepted' | 'rejected', feedback?: string) => Promise<ReviewResponse>; onRetried?: (retryExecutionId: number) => void; savedCode?: boolean; taskId?: number; executionId?: number }) {
  const [rejecting, setRejecting] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [nextSteps, setNextSteps] = useState<ReviewResponse['nextSteps']>();
  /** A double click must not send two verdicts: state updates land only after both clicks. */
  const sending = useRef(false);
  const send = async (verdict: 'accepted' | 'rejected') => {
    if (sending.current) return;
    sending.current = true;
    setPending(true); setError(undefined);
    try {
      const response = await onReview(verdict, verdict === 'rejected' ? feedback : undefined);
      if (response.retryExecutionId !== null) onRetried?.(response.retryExecutionId);
      if (verdict === 'rejected') setNextSteps(response.nextSteps);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Your answer could not be saved.');
      // Only a failure re-arms the buttons: a saved answer is final.
      sending.current = false; setPending(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const problem = feedbackProblem(feedback);
    if (problem) { setError(problem); return; }
    void send('rejected');
  };
  return (
    <section className={ds.answer} aria-label="Review the result">
      <h2 className={ds.panelTitle}>Did this do what you wanted?</h2>
      {rejecting ? (
        <form className={ds.section} onSubmit={submit}>
          <label className={ds.fieldGroup}>
            <span className={ds.fieldLabel}>{savedCode ? 'What is wrong? You can use this note in an AI repair after a new disclosure review.' : 'What is wrong? The next attempt will be told exactly this.'}</span>
            <textarea className={ds.fieldArea} value={feedback} maxLength={MAX_REVIEW_FEEDBACK_CHARS} onChange={(event) => setFeedback(event.target.value)} />
          </label>
          {savedCode ? null : <ProviderNotice>{"Your answer is saved, but a new attempt can't start until one is."}</ProviderNotice>}
          <span className={ds.counter}>{feedback.length.toLocaleString('en-US')} / {MAX_REVIEW_FEEDBACK_CHARS.toLocaleString('en-US')}</span>
          <div className={ds.row}>
            <button type="submit" className={ds.btnMain} disabled={pending}>{savedCode ? 'Save feedback' : 'Try again with this'}</button>
            <button type="button" className={ds.btnPlain} disabled={pending} onClick={() => { setRejecting(false); setError(undefined); }}>Back</button>
          </div>
        </form>
      ) : (
        <div className={ds.row}>
          <button type="button" className={ds.btnMain} disabled={pending} onClick={() => void send('accepted')}>Yes, this is what I wanted</button>
          <button type="button" className={ds.btnPlain} disabled={pending} onClick={() => setRejecting(true)}>No — here's what's wrong</button>
        </div>
      )}
      {error ? <p className={ds.dangerText} role="alert">{error}</p> : null}
      {nextSteps?.includes('connect_provider') ? <p role="status">Your answer is saved. <Link className={ds.linkButton} to="/setup">Connect an AI service</Link>, then run the task again.</p> : null}
      {nextSteps?.includes('repair') && taskId && executionId ? <div className={ds.row}><Link to="/tasks/$taskId/runs/$executionId/repair" params={{ taskId: String(taskId), executionId: String(executionId) }}>Repair with AI</Link><Link to="/tasks/$taskId/runs/$executionId" params={{ taskId: String(taskId), executionId: String(executionId) }}>Run again exactly</Link></div> : null}
    </section>
  );
}
