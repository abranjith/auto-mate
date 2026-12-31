import { useEffect, useState } from 'react';
import type { ConversationEvent, GenerationAttemptListResponse, SyntheticFixture } from '@automate/core';
import { getAttempts, getFixturesOnce } from '../../api/generation-queries';
import { FixtureNote } from './fixture-note';
import { TestRunResult } from './test-run-result';

type TestRunFinished = Extract<ConversationEvent, { type: 'test_run_finished' }>;

/**
 * A `test_run_finished` transcript entry. The event carries counts only; the
 * filtered failure text and the fixture preview are fetched from REST, the
 * same receipt pattern FEAT-105 uses for what was disclosed.
 */
export function TestRunEvent({ event, executionId, loadAttempts = getAttempts, loadFixtures = getFixturesOnce }: { event: TestRunFinished; executionId?: number; loadAttempts?: (id: number) => Promise<GenerationAttemptListResponse>; loadFixtures?: (id: number) => Promise<readonly SyntheticFixture[]> }) {
  const [diagnostics, setDiagnostics] = useState<string | null>(null);
  const [fixtures, setFixtures] = useState<readonly SyntheticFixture[]>();
  // A refused or blocked attempt ran no tests, so it has no failure text and used no test data.
  const ran = event.outcome !== 'refused' && event.outcome !== 'blocked';
  const failed = ran && event.outcome !== 'passed' && event.outcome !== 'aborted';
  useEffect(() => {
    if (executionId === undefined) return;
    let live = true;
    if (failed) void loadAttempts(executionId).then((result) => { if (live) setDiagnostics(result.attempts.find(({ id }) => id === event.attemptId)?.diagnostics ?? null); }, () => undefined);
    if (ran) void loadFixtures(executionId).then((result) => { if (live) setFixtures(result); }, () => undefined);
    return () => { live = false; };
  }, [executionId, event.attemptId, event.outcome, failed, ran, loadAttempts, loadFixtures]);
  return (
    <div>
      <TestRunResult event={event} diagnostics={diagnostics} />
      {ran ? <FixtureNote {...(fixtures ? { fixtures } : {})} /> : null}
    </div>
  );
}
