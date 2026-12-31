import { SERVER_UNREACHABLE } from '../api/api-client';
import { useHealth } from '../api/health-query';
import { ds } from '../design-system/tokens';

/** Say so under the bar when the server has a problem, and nothing otherwise (UX-007). @returns A message, or null. */
export function ServerStatus() {
  const { data, isError, isPending } = useHealth();
  if (isPending || (!isError && data?.status === 'ok')) return null;
  const message = isError || !data ? SERVER_UNREACHABLE : 'Auto-Mate cannot read its saved data. Close it and start it again.';
  return <p role="alert" className={ds.serverProblem}>{message}</p>;
}
