import { describe, expect, it } from 'vitest';
import { Value } from '@sinclair/typebox/value';
import { CreateTaskRequestSchema } from '../../contracts/task-api';
import { SignInStateSchema, StartSignInRequestSchema, UseSignInRequestSchema, SignInAnswerRequestSchema, type SignInState } from '../../contracts/credential-api';
import { SetupEventRequestSchema } from '../../contracts/setup-api';

const state: SignInState = { id: 'a', provider: 'p', method: 'api_key', phase: 'question', question: { id: 'q', type: 'secret', message: 'Key?' }, notices: [], expiresAt: '2026-01-01T00:00:00.000Z', check: null, error: null, permissionsRestricted: true };

describe('sign-in contracts', () => {
  it('accepts a sign-in state and refuses one that carries an answer', () => {
    expect(Value.Check(SignInStateSchema, state)).toBe(true);
    expect(Value.Check(SignInStateSchema, { ...state, value: 'secret' })).toBe(false);
    expect(Value.Check(SignInStateSchema, { ...state, question: { ...state.question, value: 'secret' } })).toBe(false);
  });
  it('accepts only the two methods', () => {
    expect(Value.Check(StartSignInRequestSchema, { provider: 'p', method: 'oauth' })).toBe(true);
    expect(Value.Check(StartSignInRequestSchema, { provider: 'p', method: 'password' })).toBe(false);
    expect(Value.Check(StartSignInRequestSchema, { provider: '', method: 'oauth' })).toBe(false);
  });
  it('leaves the length of an answer to the service', () => {
    expect(Value.Check(SignInAnswerRequestSchema, { questionId: 'q', value: 'x'.repeat(5000) })).toBe(true);
    expect(Value.Check(SignInAnswerRequestSchema, { questionId: 'q' })).toBe(false);
  });
  it('lets a switch name nothing', () => { expect(Value.Check(UseSignInRequestSchema, {})).toBe(true); });
  it('accepts only known setup events', () => {
    expect(Value.Check(SetupEventRequestSchema, { event: 'started' })).toBe(true);
    expect(Value.Check(SetupEventRequestSchema, { event: 'other' })).toBe(false);
  });
  it('accepts a task with a sample id', () => { expect(Value.Check(CreateTaskRequestSchema, { prompt: 'x', sampleId: 'potholes' })).toBe(true); });
});
