import { Navigate, createFileRoute } from '@tanstack/react-router';
import { useSetupState } from '../api/setup-queries';
import { HomePage } from '../components/home/home-page';
import { ds } from '../design-system/tokens';

/**
 * Open setup on a new installation, and Home otherwise.
 *
 * Only this address redirects. When the answer cannot be read, Home opens.
 */
function Start() {
  const setup = useSetupState();
  if (setup.isPending) return <p role="status" className={ds.smallMuted}>Loading…</p>;
  if (setup.data?.showOnOpen) return <Navigate to="/setup" replace />;
  return <HomePage />;
}

export const Route = createFileRoute('/')({ component: Start });
