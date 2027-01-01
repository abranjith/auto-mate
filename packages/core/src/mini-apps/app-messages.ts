// What an app's frame and the page around it may say to each other (FEAT-125).
//
// The frame holds code the AI wrote, so everything it sends is untrusted. The
// page accepts one hello with one private port, then only the messages below,
// over that port. None of them names an app: which data is read or written comes
// from the page's own address.

import { Type, type Static } from '@sinclair/typebox';

/** The one window message the page listens for. It carries the private port. */
export const APP_HELLO = 'automate-app-hello';

/** Why an app did not open properly. `timeout` and `left` are decided by the page, not reported by the app. */
export const APP_PROBLEM_KINDS = ['error', 'rejection', 'blocked', 'timeout', 'left'] as const;
export type AppProblemKind = (typeof APP_PROBLEM_KINDS)[number];

/** Error types that may be stored. Any other name is dropped, because an app can put anything in it. */
export const APP_ERROR_NAMES: readonly string[] = Object.freeze([
  'Error', 'AggregateError', 'EvalError', 'RangeError', 'ReferenceError', 'SyntaxError', 'TypeError', 'URIError',
  'AbortError', 'DataCloneError', 'HierarchyRequestError', 'InvalidAccessError', 'InvalidCharacterError', 'InvalidStateError',
  'NetworkError', 'NotAllowedError', 'NotFoundError', 'NotSupportedError', 'QuotaExceededError', 'SecurityError',
]);
/** Browser rules that may be stored. Any other name is dropped. */
export const APP_BLOCKED_DIRECTIVES: readonly string[] = Object.freeze([
  'base-uri', 'child-src', 'connect-src', 'default-src', 'font-src', 'form-action', 'frame-src', 'img-src', 'manifest-src', 'media-src',
  'object-src', 'script-src', 'script-src-attr', 'script-src-elem', 'style-src', 'style-src-attr', 'style-src-elem', 'worker-src',
]);

const Short = Type.String({ maxLength: 100 });
const MAX_LINE = 1_000_000;
const Line = Type.Integer({ minimum: 1, maximum: MAX_LINE });
const Closed = { additionalProperties: false } as const;
const RequestId = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });

/** A problem as it is sent and stored: a kind, an error type, a line, and a blocked rule. Never the error's message, which can hold what the person typed. */
export const AppProblemSchema = Type.Object({
  kind: Type.Union(APP_PROBLEM_KINDS.map((kind) => Type.Literal(kind))),
  errorName: Type.Optional(Short), line: Type.Optional(Line), directive: Type.Optional(Short),
}, Closed);
export type AppProblem = Static<typeof AppProblemSchema>;

/** Everything an app may send over its port. */
export const AppMessageSchema = Type.Union([
  Type.Object({ type: Type.Literal('loaded') }, Closed),
  Type.Object({ type: Type.Literal('problem'), kind: Type.Union([Type.Literal('error'), Type.Literal('rejection'), Type.Literal('blocked')]), errorName: Type.Optional(Short), line: Type.Optional(Line), directive: Type.Optional(Short) }, Closed),
  Type.Object({ type: Type.Literal('load'), id: RequestId }, Closed),
  Type.Object({ type: Type.Literal('save'), id: RequestId, value: Type.Unknown() }, Closed),
  /** The answer to `flush`: every waiting save has been sent. */
  Type.Object({ type: Type.Literal('flushed') }, Closed),
]);
export type AppMessage = Static<typeof AppMessageSchema>;

/** Why a save did not happen. */
export const APP_SAVE_REFUSALS = ['too_large', 'unavailable', 'conflict', 'too_many', 'failed'] as const;
export type AppSaveRefusal = (typeof APP_SAVE_REFUSALS)[number];
/** What `automate.save()` resolves with. */
export type AppSaveResult = { readonly ok: true } | { readonly ok: false; readonly reason: AppSaveRefusal };
/** Everything the page may send over the port. */
export type AppReply =
  | { readonly type: 'load_result'; readonly id: number; readonly value: unknown }
  | { readonly type: 'save_result'; readonly id: number; readonly result: AppSaveResult }
  | { readonly type: 'flush' };

/**
 * Keep only the parts of a reported problem that are safe to store.
 *
 * @param problem A problem that already matches `AppProblemSchema`.
 * @returns The same problem without a name that is not on the fixed lists.
 * @example boundAppProblem({ kind: 'error', errorName: 'my secret' }) // { kind: 'error' }
 */
export function boundAppProblem(problem: AppProblem): AppProblem {
  return {
    kind: problem.kind,
    ...(problem.errorName !== undefined && APP_ERROR_NAMES.includes(problem.errorName) ? { errorName: problem.errorName } : {}),
    ...(problem.line !== undefined ? { line: problem.line } : {}),
    ...(problem.directive !== undefined && APP_BLOCKED_DIRECTIVES.includes(problem.directive) ? { directive: problem.directive } : {}),
  };
}
