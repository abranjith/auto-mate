import { pinApp, useRefreshApps } from '../../api/mini-app-queries';
import { ds } from '../../design-system/tokens';
import { useOnce } from '../shared/use-once';

/** Keep an app on the home page, or take it off. It changes only once the server has saved it. */
export function PinButton({ id, name, pinned }: { readonly id: number; readonly name: string; readonly pinned: boolean }) {
  const refresh = useRefreshApps();
  const { pending, error, run } = useOnce();
  return <>
    <button type="button" className={ds.btnToggle} aria-pressed={pinned} aria-label={`Pin to Home: ${name}`} title="Pin to Home" disabled={pending} onClick={() => void run(async () => { await pinApp(id, !pinned); await refresh(); })}>Pin</button>
    {error ? <span role="alert" className={ds.dangerText}>{error}</span> : null}
  </>;
}
