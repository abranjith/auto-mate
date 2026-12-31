import { describe, expect, it } from 'vitest';
import { AutoMateError } from '../../errors/automate-error';
import { ERROR_CODES } from '../../errors/error-codes';
import {
  AgentAuthUnavailableError, AgentModelNotFoundError, AgentSessionStartFailedError,
  AgentSignInExpiredError, AgentStartupError,
} from '../../errors/agent-errors';

const KEY_SHAPES = /sk-[A-Za-z0-9-]{8,}|ghp_[A-Za-z0-9]{8,}|AKIA[0-9A-Z]{16}|Bearer\s+\S+/;

describe('agent startup errors', () => {
  it('extends the application error hierarchy', () => {
    const error = new AgentModelNotFoundError();
    expect(error).toBeInstanceOf(AutoMateError);
    expect(error).toBeInstanceOf(AgentStartupError);
    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe(ERROR_CODES.AGENT_MODEL_NOT_FOUND);
  });
  it.each([
    [new AgentModelNotFoundError(), ERROR_CODES.AGENT_MODEL_NOT_FOUND],
    [new AgentAuthUnavailableError(), ERROR_CODES.AGENT_AUTH_UNAVAILABLE],
    [new AgentSignInExpiredError(), ERROR_CODES.AGENT_SIGN_IN_EXPIRED],
    [new AgentSessionStartFailedError('bad cwd'), ERROR_CODES.AGENT_SESSION_START_FAILED],
  ])('each subclass keeps its own code', (error, code) => {
    expect(error.code).toBe(code);
    expect(error.toAgentError()).toEqual({ code, message: error.message });
  });
  it.each([new AgentModelNotFoundError(), new AgentAuthUnavailableError(), new AgentSignInExpiredError()])('says what to do in plain words: $code', (error) => {
    expect(error.message).toMatch(/Choose another model|Connect one|sign in again/);
    expect(error.message).not.toMatch(KEY_SHAPES);
    expect(error.message).not.toMatch(/credential|provider|[A-Z]+_[A-Z]+/);
  });
  it('omits stack and private details from the API envelope', () => {
    const error = new AgentSessionStartFailedError('the provider refused the session');
    expect(error.toJSON()).toEqual({ error: { code: ERROR_CODES.AGENT_SESSION_START_FAILED, message: error.message } });
    expect(Object.keys(error.toJSON().error)).not.toContain('details');
    expect(JSON.stringify(error.toJSON())).not.toContain('stack');
  });
  it('carries a correlation id into the envelope only when one is set', () => {
    const error = new AgentSessionStartFailedError('reason');
    expect(error.toJSON().error.correlationId).toBeUndefined();
  });
});
