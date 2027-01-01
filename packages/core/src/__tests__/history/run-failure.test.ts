import { describe, expect, it } from 'vitest';
import { describeLimitBreach } from '../../execution/runtime-environment';
import { describeRunFailure, type RunFailureInput } from '../../history/run-failure';
import type { GenerationAttempt } from '../../contracts/generation-api';

const base: RunFailureInput = { status: 'failed', errorCode: null, errorMessage: 'It stopped.', correlationId: null, scriptRun: null, artifacts: [], checks: null, generation: null, reviewFeedback: null };
const script: NonNullable<RunFailureInput['scriptRun']> = { status: 'timed_out', exitCode: null, limitBreached: 'time', manifestPresent: false, declaredOutputCount: 0 };

describe('describeRunFailure', () => {
  it('prioritizes an interruption over a script run', () => {
    const result = describeRunFailure({ ...base, errorCode: 'EXECUTION_INTERRUPTED', scriptRun: script, correlationId: 'abc' });
    expect(result.headline).toBe('Interrupted');
    expect(result.technical).toEqual({ code: 'EXECUTION_INTERRUPTED', correlationId: 'abc' });
  });
  it('keeps FEAT-108 limit wording verbatim', () => {
    const result = describeRunFailure({ ...base, scriptRun: script });
    expect(result.limit).toBe(describeLimitBreach('time'));
  });
  it('points blocked checks to their report', () => {
    const result = describeRunFailure({ ...base, checks: { status: 'blocked', summary: 'Two checks failed.' } });
    expect(result.headline).toBe("The code didn't pass its checks.");
    expect(result.nextSteps.map((step) => step.action)).toEqual(['open_checks', 'retry_with_detail']);
  });
  it('explains code stopped before it ran, with the checks step only when a report shows the block', () => {
    const blocked = { ...base, errorCode: 'SAFEGUARD_BLOCKED', errorMessage: "This code can't run yet: 1 blocked action." };
    const result = describeRunFailure({ ...blocked, checks: { status: 'blocked', summary: 'One blocked action.' } });
    expect(result).toMatchObject({ tone: 'problem', headline: 'Auto-Mate stopped this code before it ran.', detail: blocked.errorMessage });
    expect(result.nextSteps.map((step) => step.action)).toEqual(['open_checks', 'retry_with_detail']);
    // Approved before the update: the old report passed, and the script run row only says it did not start.
    const run = { ...script, status: 'errored' as const, limitBreached: null };
    const approved = describeRunFailure({ ...blocked, checks: { status: 'passed', summary: 'All checks passed.' }, scriptRun: run });
    expect(approved.headline).toBe(result.headline);
    expect(approved.nextSteps.map((step) => step.action)).toEqual(['retry_with_detail']);
    for (const text of [result.headline, result.detail]) expect(text).not.toMatch(/_|\.py/);
  });
  it('shows why a run did not start when its code could not be checked', () => {
    const result = describeRunFailure({ ...base, errorCode: 'CHECKER_UNAVAILABLE', errorMessage: 'Nothing was started.', scriptRun: { ...script, status: 'errored', limitBreached: null } });
    expect(result).toMatchObject({ tone: 'problem', headline: "This run didn't start.", detail: 'Nothing was started.' });
  });
  it('shows a generation give-up and the transcript step', () => {
    const attempt: GenerationAttempt = { id: 1, executionId: 2, codeVersionId: 3, attempt: 1, status: 'failed', refusalReason: null, testsTotal: 3, testsPassed: 2, testsFailed: 1, exitCode: 1, manifestPresent: false, diagnosticDigest: null, droppedLineCount: 0, durationMs: 5, startedAt: '2026-09-26T10:00:00.000Z', settledAt: '2026-09-26T10:00:01.000Z', diagnostics: null };
    const result = describeRunFailure({ ...base, generation: { summary: 'All attempts stopped.', attempts: [attempt] } });
    expect(result.headline).toBe("I couldn't write working code for this.");
    expect(result.attempts).toEqual(['Attempt 1: 1 of 3 tests failed.']);
    expect(result.nextSteps.map((step) => step.action)).toContain('open_transcript');
  });
  it('says the person cancelled, even when the AI had finished its code', () => {
    const generation = { summary: 'Chose attempt 1 of 3 as the final version, which passed its own tests.', attempts: [] };
    const failure = describeRunFailure({ ...base, status: 'aborted', errorCode: null, errorMessage: null, generation });
    expect([failure.tone, failure.headline, failure.detail]).toEqual(['notice', 'You cancelled this run.', null]);
    expect(describeRunFailure({ ...base, status: 'failed', errorCode: null, generation }).headline).toBe("I couldn't write working code for this.");
  });
  it('names cancellation, rejection, and fallback separately', () => {
    expect(describeRunFailure({ ...base, status: 'aborted' }).headline).toBe('You cancelled this run.');
    expect(describeRunFailure({ ...base, status: 'rejected', reviewFeedback: 'Wrong total' }).detail).toContain('Wrong total');
    expect(describeRunFailure(base).detail).toBe('It stopped.');
    for (const status of ['aborted', 'rejected', 'failed'] as const) expect(describeRunFailure({ ...base, status }).headline).not.toMatch(/[A-Z]+_[A-Z_]+/);
  });
  it.each(['RUN_OUTPUT_MISSING', 'SCRIPT_FAILED'])('reads a non-zero exit as a script error whether the row says %s or not', (errorCode) => {
    const run = { ...script, status: 'failed' as const, exitCode: 3, limitBreached: null };
    const result = describeRunFailure({ ...base, errorCode, scriptRun: run });
    const uncoded = describeRunFailure({ ...base, scriptRun: run });
    expect(result).toEqual({ ...uncoded, technical: { ...uncoded.technical, code: errorCode } });
    expect(result.headline).not.toBe(describeRunFailure({ ...base, errorCode, scriptRun: { ...run, exitCode: 0 } }).headline);
  });

  describe('when the AI service could not be used', () => {
    const withAttempts = { summary: 'One attempt did not pass.', attempts: [] };
    it.each([
      ['AGENT_REQUEST_REFUSED', 'The AI service did not accept the request.', ['connect_provider', 'retry_with_detail']],
      ['AGENT_SIGN_IN_EXPIRED', 'Auto-Mate could not renew your sign-in.', ['connect_provider', 'retry_with_detail']],
      ['AGENT_AUTH_UNAVAILABLE', 'No AI service is connected.', ['connect_provider', 'retry_with_detail']],
      ['AGENT_MODEL_NOT_FOUND', 'The chosen AI model is not available.', ['connect_provider', 'retry_with_detail']],
      ['AGENT_PROVIDER_UNAVAILABLE', 'The AI service could not be reached, or it is busy.', ['retry_with_detail']],
    ])('%s explains the connection, not the code', (errorCode, headline, actions) => {
      const result = describeRunFailure({ ...base, errorCode, errorMessage: 'raw 401 from the vendor', generation: withAttempts });
      expect(result.headline).toBe(headline);
      expect(result.nextSteps.map(({ action }) => action)).toEqual(actions);
      expect(JSON.stringify({ ...result, technical: null })).not.toContain('raw 401');
      expect(result.nextSteps.at(-1)?.label).toBe('Try again');
    });
    it('comes before the script, the checks, and the attempts, and after an interruption', () => {
      const blocked = { status: 'blocked', summary: 'x' };
      expect(describeRunFailure({ ...base, errorCode: 'AGENT_REQUEST_REFUSED', scriptRun: script, checks: blocked, generation: withAttempts }).headline).toContain('AI service');
      expect(describeRunFailure({ ...base, errorCode: 'EXECUTION_INTERRUPTED', generation: withAttempts }).headline).not.toContain('AI service');
    });
    it('leaves a cancelled run alone', () => {
      expect(describeRunFailure({ ...base, status: 'aborted', errorCode: null }).headline).toBe('You cancelled this run.');
    });
  });
});

describe('code that kept breaking the rules', () => {
  const generation = { summary: 'Three attempts.', attempts: [] };
  it('says so, that nothing ran, and what the person can do', () => {
    const result = describeRunFailure({ ...base, generation, rulesBroken: true });
    expect(result).toMatchObject({ tone: 'problem', headline: "The AI couldn't write code that passes Auto-Mate's checks.", detail: 'None of it ran on your files. You can try again, try another AI model, or ask for another way.' });
    expect(result.nextSteps.map((step) => step.action)).toEqual(['open_transcript']);
  });
  it('leaves other failures with their own words', () => {
    expect(describeRunFailure({ ...base, generation }).headline).toBe("I couldn't write working code for this.");
    expect(describeRunFailure({ ...base, generation, rulesBroken: false }).headline).toBe("I couldn't write working code for this.");
    expect(describeRunFailure({ ...base, errorCode: 'EXECUTION_INTERRUPTED', generation, rulesBroken: true }).headline).toBe('Interrupted');
  });
});
