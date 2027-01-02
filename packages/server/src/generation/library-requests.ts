// ---------------------------------------------------------------------------
// The AI asks for a library; the person decides (FEAT-123 TASK-008).
//
//   check → ask about what is neither popular nor already allowed → install
//
// The checks run first, so a question is only raised about a library that
// passed them. Nothing is installed before the answer. Requests in one run add
// up: each one is checked together with what the run already added, because all
// of them share one environment.
//
// The AI gets the application's own sentences. Text from PyPI, OSV, or uv
// reaches neither the AI, nor the transcript, nor the log.
// ---------------------------------------------------------------------------

import { ADD_LIBRARY, AutoMateError, LibraryCheckUnavailableError, LibraryRefusedError, MAX_LIBRARY_REASON_CHARS, SKIP_LIBRARY, libraryQuestionKey, needsLibraryQuestion, normalizeLibraryName, parseLibraryQuestionKey, type LibraryStep, type UnnumberedConversationEvent } from '@automate/core';
import type { Logger } from 'pino';
import type { AllowedLibraryRepository } from '../db/repositories/allowed-library-repository';
import type { ClarificationRepository, NewQuestion } from '../db/repositories/clarification-repository';
import type { CodeVersionRepository } from '../db/repositories/code-version-repository';
import type { LibrarySet, LibrarySetRepository } from '../db/repositories/library-set-repository';
import type { ClarificationService } from '../disclosure/clarification-service';
import type { LibraryService } from '../libraries/index';
import type { CodeWorkspace } from './code-workspace';
import type { GenerationRun, GenerationRuns } from './generation-run';

export interface LibraryRequestsDependencies {
  readonly libraries: Pick<LibraryService, 'check' | 'install'>;
  readonly sets: Pick<LibrarySetRepository, 'save' | 'getById'>;
  readonly allowed: Pick<AllowedLibraryRepository, 'find' | 'allow'>;
  readonly questions: Pick<ClarificationService, 'askAboutLibraries'>;
  readonly clarifications: Pick<ClarificationRepository, 'listByExecution'>;
  readonly versions: Pick<CodeVersionRepository, 'librarySetOf'>;
  readonly workspace: Pick<CodeWorkspace, 'useLibraries'>;
  readonly runs: Pick<GenerationRuns, 'get'>;
  readonly publish: (executionId: number, event: UnnumberedConversationEvent) => void;
  readonly logger: Pick<Logger, 'info' | 'warn'>;
}

/** What the AI gets back from one request. */
export interface LibraryAnswer {
  readonly outcome: 'added' | 'included' | 'declined' | 'refused' | 'unavailable' | 'stopped';
  /** Every library the task can now import beyond the included ones. */
  readonly added?: readonly { readonly name: string; readonly version: string }[];
  /** Requested libraries the person said no to. */
  readonly declined?: readonly string[];
  readonly message: string;
}

const WRITE_AGAIN = 'Now write the script and its tests. Files from an earlier test run must be written again.';
const DO_WITHOUT = 'Do the task without it, and do not ask for it again.';

/** Answers the AI's requests for libraries, one at a time within a run. */
export class LibraryRequests {
  private readonly last = new Map<number, Promise<unknown>>();
  constructor(private readonly deps: LibraryRequestsDependencies) {}

  /**
   * Check libraries, ask the person where needed, and install them.
   * @param names Library names as the AI wrote them.
   * @param reason Why the task needs them, in the AI's words.
   * @returns What happened. A refusal, a "no", and a failed service are answers, never errors.
   */
  async request(executionId: number, callId: string, names: readonly string[], reason: string): Promise<LibraryAnswer> {
    const run = this.deps.runs.get(executionId);
    if (!run) throw new AutoMateError('EXECUTION_NOT_RUNNING', 'Libraries can only be added while the script is being written.');
    // Two calls in one turn would both build on the same set, and could ask two questions at once.
    const turn = (this.last.get(executionId) ?? Promise.resolve()).catch(() => undefined).then(() => this.answer(run, callId, names, reason));
    this.last.set(executionId, turn);
    try { return await turn; } finally { if (this.last.get(executionId) === turn) this.last.delete(executionId); }
  }

  /** Turn every expected failure into an answer the AI can work with. */
  private async answer(run: GenerationRun, callId: string, names: readonly string[], reason: string): Promise<LibraryAnswer> {
    try { return await this.add(run, callId, names, reason); }
    catch (cause) {
      if (run.signal.aborted) return { outcome: 'stopped', message: 'The run was stopped.' };
      if (cause instanceof LibraryRefusedError) return this.notAdded(run, 'refused', cause.library ? [cause.library] : [], cause.message);
      if (cause instanceof LibraryCheckUnavailableError) return this.notAdded(run, 'failed', this.normalized(names), cause.message);
      if (cause instanceof QuestionNotAsked) return this.notAdded(run, 'failed', this.normalized(names), cause.message);
      this.deps.logger.warn({ executionId: run.executionId, code: cause instanceof AutoMateError ? cause.code : 'INTERNAL_ERROR' }, 'library request failed');
      return this.notAdded(run, 'failed', this.normalized(names), 'It could not be installed.');
    }
  }

  private async add(run: GenerationRun, callId: string, names: readonly string[], reason: string): Promise<LibraryAnswer> {
    const earlier = this.declinedEarlier(run.executionId);
    const wanted = names.filter((name) => !earlier.has(normalizeLibraryName(name) ?? ''));
    if (wanted.length === 0) return declined(this.normalized(names));
    const current = this.current(run.executionId);
    let { plan } = await this.deps.libraries.check([...current?.requested ?? [], ...wanted], run.signal);
    if (!plan) return { outcome: 'included', message: 'These libraries are already installed. Import them and go on.' };
    const no = await this.ask(run, callId, this.deps.sets.save(plan), reason);
    if (no.length > 0) {
      const rest = plan.requested.filter((name) => !no.includes(name));
      if (rest.every((name) => current?.requested.includes(name))) return declined(no);
      // The versions were chosen for all of them together, so the rest are chosen and checked once more.
      ({ plan } = await this.deps.libraries.check(rest, run.signal));
    }
    return this.install(run, plan!, [...no, ...this.normalized(names).filter((name) => earlier.has(name))]);
  }

  /** Ask about the libraries nobody agreed to yet. @returns The names the person said no to. */
  private async ask(run: GenerationRun, callId: string, set: LibrarySet, reason: string): Promise<string[]> {
    const questions = set.records.filter(({ requested }) => requested).flatMap((record): NewQuestion[] => {
      const allowed = this.deps.allowed.find(record.name);
      if (!needsLibraryQuestion(record, allowed)) return [];
      return [{ findingKey: libraryQuestionKey({ librarySetId: set.id, name: record.name, moved: allowed !== undefined }), impact: 'meaning', promptText: `The AI wants to add ${record.name}`, rationale: reason.slice(0, MAX_LIBRARY_REASON_CHARS), options: [{ value: ADD_LIBRARY, label: 'Add it' }, { value: SKIP_LIBRARY, label: "Don't add it" }], proposedDefault: SKIP_LIBRARY }];
    });
    if (questions.length === 0) return [];
    const settled = await this.deps.questions.askAboutLibraries(run.executionId, callId, questions);
    if (!settled) throw new QuestionNotAsked();
    const answers = new Map(settled.questions.map(({ findingKey, answer }) => [parseLibraryQuestionKey(findingKey)?.name, answer]));
    for (const { name, origin } of set.records) if (answers.get(name) === ADD_LIBRARY) this.deps.allowed.allow(name, origin);
    return [...answers].flatMap(([name, answer]) => (name !== undefined && answer !== ADD_LIBRARY ? [name] : []));
  }

  /** Build the environment and use it for everything this run writes from now on. */
  private async install(run: GenerationRun, plan: Parameters<LibraryService['install']>[0], no: readonly string[]): Promise<LibraryAnswer> {
    this.step(run, 'adding', plan.requested);
    const set = await this.deps.libraries.install(plan, run.signal);
    run.signal.throwIfAborted();
    this.deps.workspace.useLibraries(run.executionId, set.id);
    this.step(run, 'added', set.requested);
    const added = set.records.filter(({ requested }) => requested).map(({ name, version }) => ({ name, version }));
    return { outcome: 'added', added, ...(no.length ? { declined: no } : {}), message: `${no.length ? `The person chose not to add ${no.join(', ')}. ` : ''}${added.map(({ name, version }) => `${name} ${version}`).join(', ')} can be imported. ${WRITE_AGAIN}` };
  }

  private notAdded(run: GenerationRun, step: 'refused' | 'failed', libraries: readonly string[], reason: string): LibraryAnswer {
    this.step(run, step, libraries, reason);
    return { outcome: step === 'refused' ? 'refused' : 'unavailable', message: `${reason} ${DO_WITHOUT}` };
  }

  private step(run: GenerationRun, step: LibraryStep, libraries: readonly string[], reason: string | null = null): void {
    this.deps.publish(run.executionId, { type: 'library_step', step, libraries: [...libraries], reason, at: new Date().toISOString() });
  }

  /** What the run added so far. */
  private current(executionId: number): LibrarySet | undefined {
    const id = this.deps.versions.librarySetOf(executionId);
    return id === null ? undefined : this.deps.sets.getById(id);
  }

  /** Names the person already said no to in this run. */
  private declinedEarlier(executionId: number): Set<string> {
    return new Set(this.deps.clarifications.listByExecution(executionId).filter(({ status }) => status === 'answered').flatMap(({ questions }) => questions).flatMap(({ findingKey, answer }) => {
      const about = parseLibraryQuestionKey(findingKey);
      return about && answer !== ADD_LIBRARY ? [about.name] : [];
    }));
  }

  private normalized(names: readonly string[]): string[] { return [...new Set(names.flatMap((name) => normalizeLibraryName(name) ?? []))]; }
}

/** Too many runs are already waiting for the person. */
class QuestionNotAsked extends Error { constructor() { super('Too many runs are already waiting for an answer, so nobody could be asked.'); } }

function declined(names: readonly string[]): LibraryAnswer {
  return { outcome: 'declined', declined: names, message: `The person chose not to add ${names.join(', ')}. Find another way to do the task, and do not ask for it again.` };
}
