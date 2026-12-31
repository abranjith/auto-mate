// Request and response shapes for the guided first run (FEAT-116).

import { Type, type Static } from '@sinclair/typebox';

const Closed = { additionalProperties: false } as const;

/** The three setup steps, in the order they are shown. */
export const SETUP_STEPS = ['connect', 'what_is_sent', 'sample'] as const;
export type SetupStepId = (typeof SETUP_STEPS)[number];
const SetupStepIdSchema = Type.Union(SETUP_STEPS.map((step) => Type.Literal(step)));

/** `GET /api/setup`. */
export const SetupStateSchema = Type.Object({
  steps: Type.Array(Type.Object({ id: SetupStepIdSchema, done: Type.Boolean() }, Closed)),
  /** The first step that is not done, or null when all are. */
  currentStep: Type.Union([SetupStepIdSchema, Type.Null()]),
  /** True when the start page should open setup by itself. */
  showOnOpen: Type.Boolean(),
  finished: Type.Boolean(),
  /** The latest task started from a sample, while that task still exists. */
  sampleTask: Type.Union([Type.Object({ taskId: Type.Integer({ minimum: 1 }), executionId: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]), status: Type.Union([Type.String(), Type.Null()]) }, Closed), Type.Null()]),
}, Closed);

/** What a person did during setup. Every event is safe to repeat. */
export const SETUP_EVENTS = ['started', 'provider_confirmed', 'disclosure_seen', 'dismissed', 'finished'] as const;
export type SetupEvent = (typeof SETUP_EVENTS)[number];

/** `POST /api/setup/events`. */
export const SetupEventRequestSchema = Type.Object({ event: Type.Union(SETUP_EVENTS.map((event) => Type.Literal(event))) }, Closed);

export type SetupState = Static<typeof SetupStateSchema>;
export type SetupEventRequest = Static<typeof SetupEventRequestSchema>;
