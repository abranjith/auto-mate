// Which file the AI starts from when it changes or fixes an app (FEAT-125).

import { MiniAppNotFoundError, type AppProblem } from '@automate/core';
import type { ExecutionRepository, ExecutionRow } from '../db/repositories/execution-repository';
import type { MiniAppCandidateRepository, MiniAppCandidateRow } from '../db/repositories/mini-app-candidate-repository';
import type { MiniAppRepository } from '../db/repositories/mini-app-repository';

export interface AppSource {
  /** Null when the run makes a new app from nothing. */
  readonly html: string | null;
  readonly baseVersionNumber: number | null;
  /** Why the file it starts from did not open properly, if that is known. */
  readonly problem: AppProblem | null;
}
export interface AppSourceDependencies {
  readonly apps: MiniAppRepository;
  readonly candidates: MiniAppCandidateRepository;
  readonly executions: ExecutionRepository;
}

/** The stored problem. Text that cannot be read counts as no problem. */
export function parseProblem(stored: string | null): AppProblem | null {
  if (stored === null) return null;
  try { return JSON.parse(stored) as AppProblem; } catch { return null; }
}

/** The file of a run the person rejected. */
function rejectedCandidate(deps: AppSourceDependencies, run: ExecutionRow | undefined): MiniAppCandidateRow | undefined {
  return run?.status === 'rejected' ? deps.candidates.findPassed(run.id) : undefined;
}

/** For an app that was never kept, the newest rejected file is all there is, also when a later attempt failed. */
function newestRejected(deps: AppSourceDependencies, execution: ExecutionRow): MiniAppCandidateRow | undefined {
  const earlier = deps.executions.getRetryChain(execution.id).slice(0, -1).reverse();
  for (const run of earlier) {
    const candidate = rejectedCandidate(deps, run);
    if (candidate) return candidate;
  }
  return undefined;
}

/**
 * Choose the file to change.
 * @param execution The run being built.
 * @returns The rejected file while it still fits the app, otherwise the app's current version, otherwise nothing.
 * @throws MiniAppNotFoundError when the task belongs to an app that was deleted.
 */
export function chooseAppSource(deps: AppSourceDependencies, execution: ExecutionRow): AppSource {
  const link = deps.apps.linkOf(execution.taskId);
  if (!link) {
    const candidate = newestRejected(deps, execution);
    return { html: candidate?.html ?? null, baseVersionNumber: null, problem: parseProblem(candidate?.openProblem ?? null) };
  }
  const current = link.appId === null ? undefined : deps.apps.currentVersion(link.appId);
  if (!current) throw new MiniAppNotFoundError();
  const candidate = execution.retryOfExecutionId === null ? undefined : rejectedCandidate(deps, deps.executions.getById(execution.retryOfExecutionId));
  const fits = candidate?.baseVersionNumber === current.versionNumber;
  return { html: fits ? candidate!.html : current.html, baseVersionNumber: current.versionNumber, problem: fits ? parseProblem(candidate!.openProblem) : null };
}
