// The one tool a run without files has for making an app (FEAT-125). It stores
// what the AI sends, tells it what to fix, and never lets the HTML into the
// transcript or a log.

import { Type } from '@sinclair/typebox';
import { APP_RULES, MAX_APP_HTML_BYTES, MAX_APP_NAME_CHARS, MAX_APP_SUMMARY_CHARS, checkAppHtml, describeAppProblem, sha256Hex, utf8ByteLength, type AgentToolDefinition, type UnnumberedConversationEvent } from '@automate/core';
import type { Logger } from 'pino';
import type { MiniAppCandidateRepository } from '../db/repositories/mini-app-candidate-repository';
import type { GenerationBudget } from '../generation/generation-budget';

const Parameters = Type.Object({
  name: Type.String({ maxLength: MAX_APP_NAME_CHARS, pattern: '\\S', description: 'A short name for the app, as the person would say it.' }),
  summary: Type.String({ maxLength: MAX_APP_SUMMARY_CHARS, pattern: '\\S', description: 'One or two plain sentences about what the app does.' }),
  html: Type.String({ description: 'The whole HTML file, starting with <!doctype html>.' }),
}, { additionalProperties: false });
type Submission = { readonly name: string; readonly summary: string; readonly html: string };

export interface SubmitAppToolDependencies {
  readonly executionId: number;
  readonly candidates: MiniAppCandidateRepository;
  readonly budget: GenerationBudget;
  /** The app's current version when the run was built. Null for a new app. */
  readonly baseVersionNumber: number | null;
  /** True once the run was cancelled. */
  readonly cancelled: () => boolean;
  readonly publish: (executionId: number, event: UnnumberedConversationEvent) => void;
  readonly logger: Pick<Logger, 'info'>;
}

/** Why this submission is not looked at, or null. */
function refusal(deps: SubmitAppToolDependencies): string | null {
  if (deps.cancelled()) return 'This run was stopped. Do not submit again.';
  if (deps.candidates.findPassed(deps.executionId)) return 'An app was already accepted for the person to try. Do not submit again; tell them in one or two sentences what you made.';
  const claim = deps.budget.claimAttempt();
  if (claim.granted) return null;
  return claim.reason === 'attempt_limit' ? `All ${claim.used} tries are used. Do not submit again; say in one sentence that the app could not be made.` : 'The limit for this run is reached. Do not submit again.';
}

/** Check and store one file. */
function store(deps: SubmitAppToolDependencies, { name, summary, html }: Submission) {
  const check = checkAppHtml(html);
  const byteSize = utf8ByteLength(html);
  const row = deps.candidates.add({
    executionId: deps.executionId, status: check.ok ? 'passed' : 'refused', name: name.trim(), summary: summary.trim(),
    html: byteSize > MAX_APP_HTML_BYTES ? '' : html, sha256: sha256Hex(html), byteSize,
    problems: check.problems.map(({ rule }) => rule), baseVersionNumber: deps.baseVersionNumber,
  });
  deps.publish(deps.executionId, { type: 'app_submitted', attempt: row.attempt, passed: check.ok, problemCount: check.problems.length, byteSize, at: new Date().toISOString() });
  deps.logger.info({ executionId: deps.executionId, attempt: row.attempt, passed: check.ok, byteSize, rules: check.problems.map(({ rule }) => rule) }, 'app submitted');
  return check;
}

/** Build `submit_app` for one run. */
export function createSubmitAppTool(deps: SubmitAppToolDependencies): AgentToolDefinition {
  return {
    name: 'submit_app',
    description: `Send one complete, self-contained HTML file as a small app for the person to try. It is checked against ${APP_RULES.length} rules; a refused file comes back with what to fix.`,
    parameters: Parameters,
    redactArgsInEvents: ['html', 'name', 'summary'],
    execute: async (args) => {
      const stopped = refusal(deps);
      if (stopped) return { accepted: false, message: stopped };
      const check = store(deps, args as Submission);
      if (check.ok) return { accepted: true, message: 'The file passed. The person tries it next. Say in one or two sentences what you made, without code.' };
      return { accepted: false, attemptsLeft: deps.budget.remaining(), problems: check.problems.map(({ rule, count }) => ({ rule, count, fix: describeAppProblem(rule) })) };
    },
  };
}
