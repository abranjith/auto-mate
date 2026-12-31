import { Link } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { describeProviderProblem } from '@automate/core';
import { checkConnection, refreshConnection, useReadiness } from '../../api/connection-queries';
import { ds } from '../../design-system/tokens';
import { useOnce } from '../shared/use-once';

/** The id a disabled start button points to with `aria-describedby`. */
export const PROVIDER_NOTICE_ID = 'provider-notice';

/** Whether a request for the AI cannot start. An unknown answer is not a reason to block: the server decides. @returns True only without any connection. @example const blocked = useProviderMissing(); */
export function useProviderMissing(): boolean { return useReadiness().data?.status === 'unconfigured'; }

/** The last check or run did not work, but the person may have fixed it since. */
function FailingNotice({ headline, message }: { readonly headline: string; readonly message: string }) {
  const client = useQueryClient();
  const action = useOnce();
  const check = (): void => void action.run(async () => { await checkConnection(); await refreshConnection(client); });
  return <div className={ds.noteWarning} id={PROVIDER_NOTICE_ID}>
    <p><span className={ds.warningText}>{headline}</span> {message}</p>
    <div className={ds.row}><button type="button" className={ds.btnPlainSmall} disabled={action.pending} onClick={check}>{action.pending ? 'Checking…' : 'Check again'}</button><Link className={ds.linkButton} to="/setup">Change the connection</Link></div>
    {action.error ? <p role="alert" className={ds.dangerText}>{action.error}</p> : null}
  </div>;
}

/**
 * Say that no AI service is connected, before the person writes a request (UX-024).
 *
 * @param props.primary True on New task, where connecting is the page's main action.
 * @param props.explained True where the page already explains the same problem and offers the way to fix it.
 * @param props.children What the missing connection means on this page.
 * @returns The notice, or nothing when there is no problem or it cannot be read.
 * @example <ProviderNotice primary>What you type here is kept while you set it up.</ProviderNotice>
 */
export function ProviderNotice({ primary = false, explained = false, children }: { readonly primary?: boolean; readonly explained?: boolean; readonly children?: string }) {
  const { data } = useReadiness();
  if (data?.status === 'failing' && explained) return null;
  if (data?.status === 'failing' && data.problem !== null && data.problem !== 'works') {
    const { headline, message } = describeProviderProblem(data.problem);
    return <FailingNotice headline={headline} message={message} />;
  }
  if (data?.status !== 'unconfigured') return null;
  return <div className={ds.noteWarning} id={PROVIDER_NOTICE_ID}>
    <p><span className={ds.warningText}>No AI service is connected.</span> {children ?? "The AI can't be asked for anything until one is."}</p>
    <Link className={primary ? ds.btnMain : ds.btnPlain} to="/setup">Connect an AI service</Link>
  </div>;
}
