import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { describeOpenProblem, type AppCandidate, type AppProblem } from '@automate/core';
import { messageFor } from '../../api/agent-queries';
import { getAppData, recordOpenCheck } from '../../api/mini-app-queries';
import type { AppBridgeEvents } from './app-bridge';
import { NO_DATA, savingAllowed, trialStore } from './app-data-store';
import { OpenCheck } from './open-check';

/** Where a trial is. `unreachable`: the file could not be read. `unrecorded`: the answer did not reach the server. */
export type TrialStage = 'closed' | 'checking' | 'ready' | 'failed' | 'unreachable' | 'unrecorded';

/** The stages in which the app is on screen. */
export const IS_OPEN: readonly TrialStage[] = ['checking', 'ready'];

/**
 * One try of a candidate: when it is open, whether it opened without errors, and
 * what it may read. Every try starts from a fresh copy of the saved data.
 *
 * @param executionId The run that made the file.
 * @param candidate The file, whose digest goes with the answer.
 * @returns The stage, what to tell the person, the frame's events and data, and `open`.
 */
export function useAppTrial(executionId: number, candidate: AppCandidate) {
  const client = useQueryClient();
  const [stage, setStage] = useState<TrialStage>(candidate.openCheck === 'failed' ? 'failed' : 'closed');
  const [attempt, setAttempt] = useState(0);
  const [message, setMessage] = useState(candidate.openProblem ? describeOpenProblem(candidate.openProblem) : '');
  const [notice, setNotice] = useState('');
  const check = useRef<OpenCheck | null>(null);
  useEffect(() => () => check.current?.cancel(), []);
  const appId = candidate.app?.id;
  const allowed = savingAllowed();
  // `attempt` is listed so that every try gets a copy of its own.
  const store = useMemo(() => (allowed ? trialStore(appId === undefined ? undefined : async () => (await getAppData(appId)).value) : NO_DATA), [allowed, appId, attempt]);

  const record = async (problem: AppProblem | null): Promise<void> => {
    if (problem) { setMessage(describeOpenProblem(problem)); setStage('failed'); }
    try {
      const saved = await recordOpenCheck(executionId, { sha256: candidate.sha256, result: problem ? 'failed' : 'passed', ...(problem ? { problem } : {}) });
      client.setQueryData(['app-candidate', executionId], saved);
      if (!problem) setStage('ready');
    } catch (cause) { setMessage(messageFor(cause)); setStage('unrecorded'); }
  };
  const open = (): void => {
    check.current?.cancel();
    setMessage(''); setNotice(''); setStage('checking'); setAttempt((count) => count + 1);
    check.current = new OpenCheck((problem) => void record(problem));
  };
  const events: AppBridgeEvents = {
    onLoaded: () => check.current?.loaded(),
    onProblem: (problem) => { if (!check.current?.problem(problem)) setNotice(describeOpenProblem(problem)); },
    onLeft: () => { if (!check.current?.problem({ kind: 'left' })) setNotice(describeOpenProblem({ kind: 'left' })); },
    onUnreachable: () => { check.current?.cancel(); setMessage('The app could not be loaded.'); setStage('unreachable'); },
    onSaving: (state) => {
      if (state.kind !== 'not_saving') return;
      if (state.reason === 'load_failed') setNotice('A copy of what you saved could not be loaded, so this trial starts empty.');
      if (state.reason === 'stopped' && !check.current?.problem({ kind: 'error' })) setNotice('The app sent too many messages, so it was cut off.');
    },
  };
  return { stage, attempt, message, notice, allowed, store, events, open };
}
