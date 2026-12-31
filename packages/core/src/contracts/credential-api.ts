// ---------------------------------------------------------------------------
// Request and response shapes for signing in to an AI service (FEAT-116).
//
// Secrets travel one way: a person's answer goes to the server and is never
// sent back. No response here has a field for a key, a token, or a pasted code.
// ---------------------------------------------------------------------------

import { Type, type Static } from '@sinclair/typebox';

const Closed = { additionalProperties: false } as const;
const Name = Type.String({ minLength: 1, maxLength: 200 });

/** Every way a connection check can end. Only what Pi reports in a provider-neutral way. */
export const CONNECTION_STATUSES = ['works', 'no_credential', 'not_renewed', 'model_unknown', 'temporary', 'refused'] as const;
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number];
export const ConnectionStatusSchema = Type.Union(CONNECTION_STATUSES.map((status) => Type.Literal(status)));

/** `POST /api/agent/check`: the outcome of one very short message. A failed check is a normal result. */
export const ConnectionCheckResponseSchema = Type.Object({
  status: ConnectionStatusSchema,
  /** The stable code for a problem, or null when the connection works. */
  code: Type.Union([Type.String(), Type.Null()]),
  /** The application's own explanation. */
  message: Type.String(),
  provider: Type.Union([Type.String(), Type.Null()]),
  model: Type.Union([Type.String(), Type.Null()]),
  /** Pi's own sanitized message, for technical details only. */
  technicalMessage: Type.Optional(Type.String()),
}, Closed);

const ProviderNameSchema = Type.Object({ id: Name, label: Type.String() }, Closed);

/** `GET /api/agent/personal-sign-in`: whether the person already signed in with Pi. Never a path or a secret. */
export const PersonalSignInResponseSchema = Type.Object({ found: Type.Boolean(), providers: Type.Array(ProviderNameSchema) }, Closed);

/** `POST /api/agent/use-personal-sign-in` and `/use-separate-sign-in`: which sign-in the app uses. */
export const UseSignInRequestSchema = Type.Object({ provider: Type.Optional(Name), model: Type.Optional(Name) }, Closed);

/** The outcome of a switch. `choose_*` means nothing changed yet and the person has to pick. */
export const UseSignInResponseSchema = Type.Object({
  outcome: Type.Union([Type.Literal('used'), Type.Literal('choose_provider'), Type.Literal('choose_model')]),
  providers: Type.Array(ProviderNameSchema),
  provider: Type.Union([Type.String(), Type.Null()]),
  check: Type.Union([ConnectionCheckResponseSchema, Type.Null()]),
}, Closed);

/** Where one sign-in stands. `question` and `choose_model` wait for the person; the last five are final or can be restarted. */
export const SIGN_IN_PHASES = ['question', 'waiting', 'checking', 'choose_model', 'not_saved', 'saved', 'failed', 'cancelled', 'expired'] as const;
export type SignInPhase = (typeof SIGN_IN_PHASES)[number];

/** One question Pi asks, in Pi's words. */
export const SignInQuestionSchema = Type.Object({
  id: Type.String(),
  type: Type.Union([Type.Literal('text'), Type.Literal('secret'), Type.Literal('select'), Type.Literal('manual_code')]),
  message: Type.String(),
  placeholder: Type.Optional(Type.String()),
  options: Type.Optional(Type.Array(Type.Object({ id: Type.String(), label: Type.String(), description: Type.Optional(Type.String()) }, Closed))),
}, Closed);

/** One thing Pi announces. A link is present only when it is `https`. */
export const SignInNoticeSchema = Type.Union([
  Type.Object({ type: Type.Literal('info'), message: Type.String(), links: Type.Array(Type.Object({ url: Type.String(), label: Type.String() }, Closed)) }, Closed),
  Type.Object({ type: Type.Literal('auth_url'), url: Type.Union([Type.String(), Type.Null()]), instructions: Type.Optional(Type.String()) }, Closed),
  Type.Object({ type: Type.Literal('device_code'), userCode: Type.String(), url: Type.Union([Type.String(), Type.Null()]), expiresAt: Type.Union([Type.String(), Type.Null()]) }, Closed),
  Type.Object({ type: Type.Literal('progress'), message: Type.String() }, Closed),
]);

/** The sign-in in progress, or the last one that ended. Never contains an answer. */
export const SignInStateSchema = Type.Object({
  id: Type.String(),
  provider: Type.String(),
  method: Type.Union([Type.Literal('api_key'), Type.Literal('oauth')]),
  phase: Type.Union(SIGN_IN_PHASES.map((phase) => Type.Literal(phase))),
  question: Type.Union([SignInQuestionSchema, Type.Null()]),
  notices: Type.Array(SignInNoticeSchema),
  /** When the whole sign-in ends by itself. */
  expiresAt: Type.String(),
  /** The connection check, once it has run. */
  check: Type.Union([ConnectionCheckResponseSchema, Type.Null()]),
  /** Set with `failed`: the application's own explanation. */
  error: Type.Union([Type.Object({ code: Type.String(), message: Type.String(), technicalMessage: Type.Optional(Type.String()) }, Closed), Type.Null()]),
  /** False when the saved file could not be closed to other accounts on this computer. */
  permissionsRestricted: Type.Boolean(),
}, Closed);

/** `GET /api/agent/sign-ins/current`: null when there is none, for example after a restart. */
export const CurrentSignInResponseSchema = Type.Object({ signIn: Type.Union([SignInStateSchema, Type.Null()]) }, Closed);

/** `POST /api/agent/sign-ins`. */
export const StartSignInRequestSchema = Type.Object({ provider: Name, method: Type.Union([Type.Literal('api_key'), Type.Literal('oauth')]), model: Type.Optional(Name) }, Closed);

/** The longest answer accepted, in characters. */
export const MAX_SIGN_IN_ANSWER_CHARS = 4096;

/**
 * `POST /api/agent/sign-ins/:id/answers`. The length is checked by the service,
 * so its message can say what is wrong without a schema error repeating the value.
 */
export const SignInAnswerRequestSchema = Type.Object({ questionId: Type.String({ minLength: 1 }), value: Type.String() }, Closed);

/** `DELETE /api/agent/credentials/:provider`. `remainingSource` is what still supplies a sign-in, if anything. */
export const RemoveCredentialResponseSchema = Type.Object({
  removed: Type.Boolean(),
  remainingSource: Type.Union([Type.Literal('environment'), Type.Null()]),
}, Closed);

/** `GET /api/agent/readiness`: whether a request for the AI can start. */
export const ProviderReadinessSchema = Type.Object({
  status: Type.Union([Type.Literal('ready'), Type.Literal('unconfigured'), Type.Literal('failing')]),
  /** How the last check or run ended, when it was a problem that is still open. */
  problem: Type.Union([ConnectionStatusSchema, Type.Null()]),
  checkedAt: Type.Union([Type.String(), Type.Null()]),
}, Closed);

export type ConnectionCheckResponse = Static<typeof ConnectionCheckResponseSchema>;
export type PersonalSignInResponse = Static<typeof PersonalSignInResponseSchema>;
export type UseSignInRequest = Static<typeof UseSignInRequestSchema>;
export type UseSignInResponse = Static<typeof UseSignInResponseSchema>;
export type SignInQuestion = Static<typeof SignInQuestionSchema>;
export type SignInNotice = Static<typeof SignInNoticeSchema>;
export type SignInState = Static<typeof SignInStateSchema>;
export type CurrentSignInResponse = Static<typeof CurrentSignInResponseSchema>;
export type StartSignInRequest = Static<typeof StartSignInRequestSchema>;
export type SignInAnswerRequest = Static<typeof SignInAnswerRequestSchema>;
export type RemoveCredentialResponse = Static<typeof RemoveCredentialResponseSchema>;
export type ProviderReadiness = Static<typeof ProviderReadinessSchema>;
