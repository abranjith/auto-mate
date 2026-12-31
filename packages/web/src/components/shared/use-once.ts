import { useRef, useState } from 'react';
import { messageFor } from '../../api/agent-queries';

/** One action a button starts, guarded against a second click. */
export interface OnceAction {
  readonly pending: boolean;
  /** What went wrong the last time, in plain words. */
  readonly error: string | null;
  /** Run the work, unless it is already running. */
  run(work: () => Promise<void>): Promise<void>;
}

/**
 * Run async work from a button at most once at a time.
 *
 * The guard is a ref, because a second click arrives before React has disabled
 * the button. Nothing given to `run` is kept, so it is fit for a secret.
 *
 * @returns The pending flag, the last failure, and `run`.
 * @example const action = useOnce(); void action.run(() => save());
 */
export function useOnce(): OnceAction {
  const running = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (work: () => Promise<void>): Promise<void> => {
    if (running.current) return;
    running.current = true;
    setPending(true);
    setError(null);
    try { await work(); }
    catch (cause) { setError(messageFor(cause)); }
    finally { running.current = false; setPending(false); }
  };
  return { pending, error, run };
}
