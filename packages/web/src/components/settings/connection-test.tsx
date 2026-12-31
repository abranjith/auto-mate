import type { ConnectionTestResponse, ProviderReadiness } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { CheckProblem } from '../setup/check-problem';
import type { SelectionNames } from '../shared/service-names';

/** Say when the connection was last checked. */
function checkedText(checkedAt: string | null): string {
  return checkedAt === null ? 'Not checked since Auto-Mate started.' : `Checked ${new Date(checkedAt).toLocaleString()}.`;
}

/**
 * The state of the connection in words (UX-025).
 *
 * @param props.names The service and model as Pi names them, or null when nothing is chosen.
 * @returns One line.
 * @example <ConnectionState names={names} readiness={readiness} />
 */
export function ConnectionState({ names, readiness }: { readonly names: SelectionNames | null; readonly readiness: ProviderReadiness | undefined }) {
  if (names === null || readiness?.status === 'unconfigured') return <p><span className={ds.warningText}>No AI service is connected.</span> New tasks can&apos;t start until one is.</p>;
  const works = readiness?.status === 'ready' && readiness.checkedAt !== null;
  const word = readiness?.status === 'failing' ? <span className={ds.dangerText}>Not working. </span> : works ? <span className={ds.successText}>Working. </span> : null;
  return <p>{word}{names.service}, {names.model}. {readiness ? checkedText(readiness.checkedAt) : ''}</p>;
}

/**
 * The result of **Test connection**, which opens one whole session with the saved selection.
 *
 * @param props.pending True while the session is open.
 * @returns What is happening, or how it ended.
 * @example <ConnectionTestResult pending={false} result={result} service={names.service} />
 */
export function ConnectionTestResult({ pending, result, service, errorMessage }: { readonly pending: boolean; readonly result: ConnectionTestResponse | undefined; readonly service: string; readonly errorMessage?: string }) {
  if (pending) return <p className={ds.smallMuted} role="status">Sending one short message with no data from your files. The first test can take a minute or two.</p>;
  if (errorMessage !== undefined) return <p className={ds.dangerText} role="alert">{errorMessage}</p>;
  if (result === undefined) return null;
  if (result.status === 'works') return <p className={ds.successText} role="status">The connection works.</p>;
  return <CheckProblem status={result.status} service={service} {...(result.technicalMessage ? { technical: result.technicalMessage } : {})} />;
}
