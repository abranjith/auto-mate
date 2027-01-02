import type { ErrorRequestHandler } from 'express';
import { AutoMateError, ERROR_CODES } from '@automate/core';
import type { Logger } from 'pino';

/** Codes that mean the caller sent something wrong, not that the server broke. */
const CLIENT_ERROR_CODES: ReadonlySet<string> = new Set([
  ERROR_CODES.VALIDATION_ERROR,
  ERROR_CODES.AGENT_MODEL_NOT_FOUND,
  ERROR_CODES.AGENT_CONFIG_INVALID,
  ERROR_CODES.INVALID_STATE_TRANSITION,
  ERROR_CODES.UPLOAD_LIMIT_REACHED,
  ERROR_CODES.FILE_EMPTY,
  ERROR_CODES.CLARIFICATION_INVALID_ANSWER,
]);

/**
 * Recognize an error raised while reading a request body.
 *
 * `body-parser` attaches the raw body to the error it throws. That body can hold
 * a key, so the error itself must never reach the log.
 */
function bodyParserProblem(error: unknown): { readonly type: string; readonly status: number } | null {
  if (typeof error !== 'object' || error === null || !('type' in error) || !('status' in error)) return null;
  const { type, status } = error;
  return typeof type === 'string' && typeof status === 'number' && status >= 400 && status < 500 ? { type, status } : null;
}

/** Ingestion outcomes with a more specific status than "bad request" (FEAT-104). */
const INGESTION_STATUS: Readonly<Record<string, number>> = {
  // The person has to connect an AI service first (FEAT-116).
  [ERROR_CODES.AGENT_AUTH_UNAVAILABLE]: 409,
  [ERROR_CODES.UPLOAD_NOT_FOUND]: 404,
  [ERROR_CODES.UPLOAD_FILE_MISSING]: 410,
  [ERROR_CODES.UPLOAD_ALREADY_ATTACHED]: 409,
  [ERROR_CODES.UPLOAD_TOO_LARGE]: 413,
  [ERROR_CODES.UNSUPPORTED_FILE_FORMAT]: 415,
  // The file arrived intact but could not be understood as a table.
  [ERROR_CODES.PARSE_FAILED]: 422,
  [ERROR_CODES.PARSE_TIMEOUT]: 422,
  [ERROR_CODES.TOO_MANY_COLUMNS]: 422,
  [ERROR_CODES.WORKBOOK_TOO_LARGE]: 422,
  [ERROR_CODES.NO_TABULAR_CONTENT]: 422,
  // Generation (FEAT-106).
  [ERROR_CODES.CODE_VERSION_NOT_FOUND]: 404,
  [ERROR_CODES.EXECUTION_NOT_RETRYABLE]: 409,
  [ERROR_CODES.INVALID_CODE_PATH]: 400,
  [ERROR_CODES.CODE_TOO_LARGE]: 413,
  [ERROR_CODES.FIXTURE_GENERATION_FAILED]: 422,
  [ERROR_CODES.PYTHON_RUNTIME_UNAVAILABLE]: 503,
  // Verification, approval, run, and review (FEAT-107).
  [ERROR_CODES.VERIFICATION_NOT_FOUND]: 404,
  [ERROR_CODES.RUN_NOT_FOUND]: 404,
  [ERROR_CODES.VERIFICATION_BLOCKED]: 409,
  [ERROR_CODES.EXECUTION_NOT_APPROVED]: 409,
  [ERROR_CODES.APPROVAL_INTENT_MISMATCH]: 409,
  [ERROR_CODES.APPROVAL_STALE]: 409,
  [ERROR_CODES.REVIEW_NOT_PENDING]: 409,
  [ERROR_CODES.INPUT_COPY_MISMATCH]: 409,
  [ERROR_CODES.SCRIPT_FAILED]: 422,
  [ERROR_CODES.RUN_START_FAILED]: 422,
  [ERROR_CODES.RUN_MANIFEST_MISSING]: 422,
  [ERROR_CODES.RUN_OUTPUT_MISSING]: 422,
  [ERROR_CODES.CHECKER_UNAVAILABLE]: 503,
  // Added libraries (FEAT-123).
  [ERROR_CODES.LIBRARY_REFUSED]: 422,
  [ERROR_CODES.LIBRARY_CHECK_UNAVAILABLE]: 503,
  [ERROR_CODES.LIBRARY_REPORTED]: 409,
  // Artifacts (FEAT-109).
  [ERROR_CODES.ARTIFACT_NOT_FOUND]: 404,
  [ERROR_CODES.ARTIFACT_FILE_MISSING]: 410,
  [ERROR_CODES.ARTIFACT_NOT_PREVIEWABLE]: 422,
  [ERROR_CODES.ARTIFACT_NOT_TABULAR]: 422,
  [ERROR_CODES.ARTIFACT_TOO_LARGE_TO_PREVIEW]: 413,
  [ERROR_CODES.ARCHIVE_TOO_LARGE]: 413,
  [ERROR_CODES.ARTIFACT_REGISTRATION_FAILED]: 500,
  [ERROR_CODES.TASK_HAS_OPEN_RUN]: 409,
  [ERROR_CODES.TEMPLATE_NOT_FOUND]: 404,
  [ERROR_CODES.TEMPLATE_REVISION_NOT_FOUND]: 404,
  [ERROR_CODES.EXECUTION_NOT_SAVEABLE]: 409,
  [ERROR_CODES.EXECUTION_ALREADY_SAVED]: 409,
  [ERROR_CODES.INPUTS_INCOMPATIBLE]: 409,
  [ERROR_CODES.COMPATIBILITY_STALE]: 409,
  [ERROR_CODES.TEMPLATE_CHANGED]: 409,
  [ERROR_CODES.REPLAY_NOT_AVAILABLE]: 409,
  [ERROR_CODES.RETRY_USES_SAVED_CODE]: 409,
  [ERROR_CODES.REVISION_INTEGRITY]: 409,
  // Mini apps (FEAT-125).
  [ERROR_CODES.MINI_APP_NOT_FOUND]: 404,
  [ERROR_CODES.MINI_APP_VERSION_NOT_FOUND]: 404,
  [ERROR_CODES.MINI_APP_NOT_CHECKED]: 409,
  [ERROR_CODES.MINI_APP_CHANGED]: 409,
  [ERROR_CODES.MINI_APP_HAS_OPEN_CHANGE]: 409,
  [ERROR_CODES.MINI_APP_DATA_CONFLICT]: 409,
  [ERROR_CODES.MINI_APP_DATA_TOO_LARGE]: 413,
};

/** Format safe error envelopes. @param logger Fallback logger. @returns Express error middleware that sends a correlation ID. */
export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (error: unknown, _request, response, _next) => {
    const correlationId = String(response.locals.correlationId);
    const body = bodyParserProblem(error);
    if (body) {
      (response.locals.log ?? logger).info({ type: body.type, status: body.status, correlationId }, 'request body rejected');
      const message = body.status === 413 ? 'The request is too large.' : 'The request could not be read.';
      response.status(body.status === 413 ? 413 : 400).json({ error: { code: ERROR_CODES.VALIDATION_ERROR, message, correlationId } });
      return;
    }
    const known = error instanceof AutoMateError;
    const code = known ? error.code : ERROR_CODES.INTERNAL_ERROR;
    const message = known
      ? error.message
      : 'An unexpected server error occurred.';
    const notFound =
      code === ERROR_CODES.NOT_FOUND ||
      code === ERROR_CODES.TASK_NOT_FOUND ||
      code === ERROR_CODES.EXECUTION_NOT_FOUND ||
      code === ERROR_CODES.CLARIFICATION_NOT_FOUND;
    const conflict =
      code === ERROR_CODES.EXECUTION_NOT_RUNNING ||
      code === ERROR_CODES.EXECUTION_INTERRUPTED ||
      code === ERROR_CODES.EXECUTION_LIMIT_REACHED ||
      code === ERROR_CODES.DISCLOSURE_CONSENT_REQUIRED ||
      code === ERROR_CODES.DISCLOSURE_CONSENT_STALE ||
      code === ERROR_CODES.DISCLOSURE_SCOPE_NOT_GRANTED ||
      code === ERROR_CODES.PREFLIGHT_DECISION_REQUIRED ||
      code === ERROR_CODES.CLARIFICATION_NOT_PENDING ||
      code === ERROR_CODES.CLARIFICATION_LIMIT_REACHED ||
      code === ERROR_CODES.WAITING_CAPACITY_REACHED;
    const status = INGESTION_STATUS[code] ?? (CLIENT_ERROR_CODES.has(code)
      ? 400
      : notFound
        ? 404
        : code === ERROR_CODES.ORIGIN_REJECTED
          ? 403
          : conflict
            ? 409
            : 500);
    if (status >= 500)
      (response.locals.log ?? logger).error(
        { err: error, correlationId },
        'request failed',
      );
    else
      (response.locals.log ?? logger).info(
        { code, status, correlationId },
        'request rejected',
      );
    response.status(status).json({ error: { code, message, correlationId } });
  };
}
