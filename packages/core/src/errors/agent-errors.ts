// ---------------------------------------------------------------------------
// Typed agent startup failures (FEAT-102 TASK-001).
//
// Thrown from `AgentProvider.open()`; the provider never degrades to a null or
// stub client. Messages must be actionable and secret-free: they may name the
// credential SOURCE that was tried and how to configure it, never key
// material, a stack trace, or an internal path.
// ---------------------------------------------------------------------------

import { AutoMateError } from './automate-error';
import { ERROR_CODES } from './error-codes';

/** Base class for typed agent startup failures. */
export abstract class AgentStartupError extends AutoMateError {
  /** Project this error onto the render-safe seam shape. @returns A code and message safe for the UI and logs. @example error.toAgentError() */
  toAgentError(): { readonly code: string; readonly message: string } {
    return { code: this.code, message: this.message };
  }
}

/** The requested provider/model pair is unknown to the model runtime. */
export class AgentModelNotFoundError extends AgentStartupError {
  /** @example new AgentModelNotFoundError() */
  constructor() {
    super(ERROR_CODES.AGENT_MODEL_NOT_FOUND, 'The chosen AI model is not available. Choose another model on the Settings page.');
  }
}

/** No AI service is selected, or no usable credential could be resolved for it. */
export class AgentAuthUnavailableError extends AgentStartupError {
  /** @example new AgentAuthUnavailableError() */
  constructor() {
    super(ERROR_CODES.AGENT_AUTH_UNAVAILABLE, 'No AI service is connected. Connect one, then try again.');
  }
}

/** A stored account sign-in ran out and could not be renewed. */
export class AgentSignInExpiredError extends AgentStartupError {
  /** @example new AgentSignInExpiredError() */
  constructor() {
    super(ERROR_CODES.AGENT_SIGN_IN_EXPIRED, 'Auto-Mate could not renew your sign-in. Try again, or sign in again.');
  }
}

/** Session construction failed for a reason other than model or credential resolution. */
export class AgentSessionStartFailedError extends AgentStartupError {
  /** @param reason Sanitized reason the session could not start. @example new AgentSessionStartFailedError('the working directory does not exist') */
  constructor(reason: string) {
    super(ERROR_CODES.AGENT_SESSION_START_FAILED, `The agent session failed to start: ${reason}`);
  }
}

/** The saved or submitted agent configuration points at something that does not exist. */
export class AgentConfigInvalidError extends AgentStartupError {
  /** @param message Plain-English explanation of what is wrong and how to fix it. @example new AgentConfigInvalidError('The personal Pi credential file you selected does not exist.') */
  constructor(message: string) {
    super(ERROR_CODES.AGENT_CONFIG_INVALID, message);
  }
}
