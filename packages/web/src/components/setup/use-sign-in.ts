import { useCallback, useEffect, useRef, useState } from 'react';
import { AutoMateError, ERROR_CODES, type SignInState, type StartSignInRequest } from '@automate/core';
import { messageFor } from '../../api/agent-queries';
import { answerSignIn, cancelSignIn, getCurrentSignIn, saveSignInAnyway, startSignIn } from '../../api/connection-queries';

/** How often the page rereads a sign-in that is not finished. */
const POLL_MS = 1_000;
const RESTARTED = 'The sign-in ended because Auto-Mate was restarted. Nothing was saved. Start again.';

/** Whether a sign-in can still change by itself or be answered. @param signIn The state. @returns False once it has ended. @example isOpen(state) */
export function isOpen(signIn: SignInState | null): signIn is SignInState {
  return signIn !== null && !['saved', 'failed', 'cancelled', 'expired'].includes(signIn.phase);
}

/** What a sign-in form needs. No secret is part of it. */
export interface SignInControls {
  readonly signIn: SignInState | null;
  /** True while a request is on its way. */
  readonly busy: boolean;
  readonly error: string | null;
  /** Start one. A key given here answers Pi's first question for a secret, once, and is then forgotten. True when it started. */
  start(request: StartSignInRequest, key?: string): Promise<boolean>;
  /** Answer the open question. @returns True when it was accepted. */
  answer(value: string): Promise<boolean>;
  saveAnyway(): Promise<void>;
  cancel(): Promise<void>;
  /** Go back to the empty form after a sign-in ended. */
  reset(): void;
}

type Work = () => Promise<SignInState | null>;

/** Holds the state and lets one request run at a time. */
function useSignInState() {
  const [signIn, setSignIn] = useState<SignInState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const working = useRef(false);
  /** Counts changes, so an answer to an older read never overwrites a newer state. */
  const version = useRef(0);
  const act = useCallback(async (work: Work): Promise<boolean> => {
    if (working.current) return false;
    working.current = true;
    version.current += 1;
    setBusy(true);
    setError(null);
    try { setSignIn(await work()); return true; }
    catch (cause) { setError(messageFor(cause)); return false; }
    finally { version.current += 1; working.current = false; setBusy(false); }
  }, []);
  return { signIn, setSignIn, busy, error, setError, version, working, act };
}

/** Read the state once a second while it is open, and pick up one left open by an earlier page. */
function usePolling({ signIn, setSignIn, setError, version }: ReturnType<typeof useSignInState>): void {
  useEffect(() => {
    let closed = false;
    const seen = version.current;
    getCurrentSignIn().then((found) => { if (!closed && version.current === seen && isOpen(found)) setSignIn(found); }, () => { /* The form still works; the first action reports a lost server. */ });
    return () => { closed = true; };
  }, [setSignIn, version]);
  const open = isOpen(signIn);
  useEffect(() => {
    if (!open) return;
    let closed = false;
    const read = async (): Promise<void> => {
      const seen = version.current;
      try {
        const found = await getCurrentSignIn();
        if (closed || version.current !== seen) return;
        setSignIn(found);
        setError(found === null ? RESTARTED : null);
      } catch (cause) {
        if (!closed && version.current === seen && cause instanceof AutoMateError && cause.code === ERROR_CODES.CONNECTION_ERROR) setError(cause.message);
      }
    };
    const timer = setInterval(() => void read(), POLL_MS);
    return () => { closed = true; clearInterval(timer); };
  }, [open, setError, setSignIn, version]);
}

/**
 * Drive one sign-in: start it, answer Pi's questions, and follow its state.
 *
 * Leaving the page does not cancel, because the person is probably on the
 * service's own page. Coming back picks the same sign-in up again.
 *
 * @returns The state and the actions.
 * @example const controls = useSignIn(); void controls.start({ provider, method: 'oauth' });
 */
export function useSignIn(): SignInControls {
  const state = useSignInState();
  const { signIn, setSignIn, setError, act } = state;
  const heldKey = useRef<string | null>(null);
  usePolling(state);
  const secretQuestion = signIn?.question?.type === 'secret' ? signIn.question.id : null;
  const id = signIn?.id ?? null;
  useEffect(() => {
    const key = heldKey.current;
    if (id === null || secretQuestion === null || key === null) return;
    heldKey.current = null;
    void act(() => answerSignIn(id, secretQuestion, key));
  }, [act, id, secretQuestion]);
  const ended = signIn !== null && !isOpen(signIn);
  useEffect(() => { if (ended) heldKey.current = null; }, [ended]);
  const start = async (request: StartSignInRequest, key?: string): Promise<boolean> => {
    if (state.working.current) return false;
    heldKey.current = key ?? null;
    const started = await act(async () => {
      const first = await startSignIn(request);
      if (key === undefined || first?.question?.type !== 'secret') return first;
      heldKey.current = null;
      try { return await answerSignIn(first.id, first.question.id, key); }
      // The question stays open, so the person can enter the key again.
      catch (cause) { setSignIn(first); throw cause; }
    });
    if (!started) heldKey.current = null;
    return started;
  };
  const withId = (work: (current: string) => Promise<SignInState | null>) => (id === null ? Promise.resolve(false) : act(() => work(id)));
  return {
    signIn, busy: state.busy, error: state.error,
    start,
    answer: (value) => { const question = signIn?.question; return question ? withId((current) => answerSignIn(current, question.id, value)) : Promise.resolve(false); },
    saveAnyway: async () => { await withId(saveSignInAnyway); },
    cancel: async () => { heldKey.current = null; if (isOpen(signIn)) await withId(cancelSignIn); setSignIn(null); },
    reset: () => { heldKey.current = null; setSignIn(null); setError(null); },
  };
}
