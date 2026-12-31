import { describe, expect, it } from 'vitest';
import { PROVIDER_PROBLEM_CODES, describeProviderProblem, providerProblemForCode } from '../../agent/provider-problem';
import { CONNECTION_STATUSES, type ConnectionStatus } from '../../contracts/credential-api';
import { ERROR_CODES } from '../../errors/error-codes';

const problems = CONNECTION_STATUSES.filter((status): status is Exclude<ConnectionStatus, 'works'> => status !== 'works');

describe('describeProviderProblem', () => {
  it.each(problems)('explains %s in plain words and finds it again by its code', (status) => {
    const problem = describeProviderProblem(status);
    expect(problem.status).toBe(status);
    expect(`${problem.headline} ${problem.message}`).not.toMatch(/provider|credential|[A-Z]+_[A-Z]+/);
    expect(providerProblemForCode(problem.code)).toBe(problem);
    expect(PROVIDER_PROBLEM_CODES.has(problem.code)).toBe(true);
  });
  it('gives every status its own code', () => {
    expect(PROVIDER_PROBLEM_CODES.size).toBe(problems.length);
  });
  it('suggests changing the connection for everything except a temporary problem', () => {
    expect(problems.filter((status) => !describeProviderProblem(status).canReconnect)).toEqual(['temporary']);
  });
  it('does not guess which reason a refusal had', () => {
    expect(describeProviderProblem('refused').message).toMatch(/key .*may|may be wrong/);
    expect(describeProviderProblem('refused').message).toContain('credit');
    expect(describeProviderProblem('refused').message).toContain('model');
  });
  it.each([null, 'SCRIPT_FAILED', ERROR_CODES.AGENT_SESSION_START_FAILED])('finds nothing for %s', (code) => {
    expect(providerProblemForCode(code)).toBeUndefined();
  });
});
