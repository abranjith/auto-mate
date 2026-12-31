import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { describeProviderProblem, type ConnectionStatus } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { TechnicalDetails } from '../shared/technical-details';

/** The general reasons for a refusal. Auto-Mate cannot tell them apart, so it does not guess. */
const REFUSED_REASONS = ['The key is wrong or incomplete.', 'The account has no credit, or has reached a limit.', "The account doesn't include this model."] as const;

/** The first line of the note: what happened, and whether anything was saved. */
function headlineFor(status: Exclude<ConnectionStatus, 'works'>, service: string, saved: boolean | undefined): string {
  const headline = status === 'refused' ? `${service} did not accept the request.` : describeProviderProblem(status).headline;
  return saved === undefined ? headline : `${headline} ${saved ? 'The sign-in was saved.' : 'The key was not saved.'}`;
}

/**
 * Explain a check that did not work (UX-019). Focus moves here, because it appeared by itself.
 *
 * @param props.service The AI service, as Pi names it.
 * @param props.saved Whether a new sign-in was saved. Leave it out when nothing was being saved.
 * @param props.headlineId An id for the first line, so a field can name it as its description.
 * @param props.technical Pi's own message, shown only with technical details on.
 * @returns The note.
 * @example <CheckProblem status="refused" service={label} saved={false} technical={check.technicalMessage} />
 */
export function CheckProblem({ status, service, saved, technical, headlineId, children }: {
  readonly status: Exclude<ConnectionStatus, 'works'>; readonly service: string; readonly saved?: boolean; readonly technical?: string; readonly headlineId?: string; readonly children?: ReactNode;
}) {
  const note = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { note.current?.focus(); }, [status]);
  return <div ref={note} className={ds.noteDanger} role="alert" tabIndex={-1}>
    <p {...(headlineId ? { id: headlineId } : {})} className={ds.dangerText}>{headlineFor(status, service, saved)}</p>
    {status === 'refused'
      ? <><p>One of these is usually the reason:</p><ul className={ds.bullets}>{REFUSED_REASONS.map((reason) => <li key={reason}>{reason}</li>)}</ul></>
      : <p>{describeProviderProblem(status).message}</p>}
    {children}
    {technical ? <TechnicalDetails text={technical} /> : null}
  </div>;
}
