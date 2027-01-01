// ---------------------------------------------------------------------------
// `finalize_script` (FEAT-106 TASK-009).
//
// Finalizing is NOT a gate. It accepts a version whose own tests never passed
// and records `tests_passed` exactly as it stands: authorizing execution is
// FEAT-107's job, and agent progress alone never does it. What it refuses are
// mistakes the model can fix in the same turn — a second finalization, an
// entrypoint that is not a script in the version, and a declared input column
// no attached file has.
// ---------------------------------------------------------------------------

import {
  FinalizeScriptArgsSchema,
  buildDisclosurePayload,
  cleanStatedAssumptions,
  SETTINGS_ENV_NAME,
  validateDeclaredSettings,
  ValidationError,
  matchAccessReasons,
  validateCodePath,
  type AccessReason,
  type AgentToolDefinition,
  type DeclaredInput,
  type DeclaredSetting,
  type UnnumberedConversationEvent,
} from '@automate/core';
import type { Logger } from 'pino';
import type { CodeFileRow, CodeVersionRow } from '../../db/repositories/code-version-repository';
import type { ExecutionRepository } from '../../db/repositories/execution-repository';
import type { UploadProfileRepository } from '../../db/repositories/upload-profile-repository';
import type { UploadRepository } from '../../db/repositories/upload-repository';
import { executionIdOf, sealedEvent, type GenerationToolDependencies } from './tool-context';

export interface FinalizeScriptToolDependencies extends GenerationToolDependencies {
  readonly executions: ExecutionRepository;
  readonly uploads: UploadRepository;
  readonly profiles: UploadProfileRepository;
  readonly publish: (executionId: number, event: UnnumberedConversationEvent) => void;
  readonly logger: Pick<Logger, 'info'>;
}

export interface FinalizeResult { readonly codeVersionId: number; readonly digest: string; readonly attempt: number; readonly testsPassed: boolean | null }

/** Build the `finalize_script` tool. @param deps Workspace, repositories, and the transcript publisher. */
export function createFinalizeScriptTool(deps: FinalizeScriptToolDependencies): AgentToolDefinition<typeof FinalizeScriptArgsSchema> {
  return {
    name: 'finalize_script',
    description: 'Choose the version to hand to the application: the files written since the last test run, or else the most recently tested version. Give the entrypoint script, a plain-English summary for a non-programmer, the input files and columns the script needs, every output it writes (the same entries as manifest.json), the assumptions you made, why the script needs each website, other folder, and other program it uses, and any settings the person may want to change next time. Call it exactly once, then stop. A version whose tests did not pass may still be finalized; the application checks it independently before anything runs on real data.',
    parameters: FinalizeScriptArgsSchema,
    execute: async (args, context) => finalize(deps, executionIdOf(context), args),
  };
}

async function finalize(deps: FinalizeScriptToolDependencies, executionId: number, args: Parameters<ReturnType<typeof createFinalizeScriptTool>['execute']>[0]): Promise<FinalizeResult> {
  const existing = deps.versions.findFinal(executionId);
  if (existing) throw new ValidationError(`This run already finalized attempt ${existing.attempt}; it cannot be finalized twice. Stop here.`);
  const version = chooseVersion(deps, executionId);
  const entrypoint = validateCodePath(args.entrypoint, 'script');
  const files = deps.versions.listFiles([version.id]);
  const scripts = files.filter(({ role }) => role === 'script').map(({ path }) => path);
  if (!scripts.includes(entrypoint)) throw new ValidationError(`\`${entrypoint}\` is not a script in attempt ${version.attempt}. Scripts in it: ${scripts.join(', ') || 'none'}.`);
  assertColumnsExist(deps, executionId, args.declaredInputs);
  const declaredSettings = validateDeclaredSettings(args.declaredSettings ?? []);
  assertSettingsAreRead(files, declaredSettings);
  const accessReasons = args.access ?? [];
  await assertAccessIsExplained(deps, executionId, version.id, accessReasons);
  const final = deps.workspace.finalize(version.id, { entrypoint, summary: args.summary, declaredInputs: args.declaredInputs, declaredOutputs: args.declaredOutputs, assumptions: cleanStatedAssumptions(args.assumptions), declaredSettings, accessReasons });
  deps.logger.info({ executionId, codeVersionId: final.id, digest: final.contentDigest, testsPassed: final.testsPassed, settingCount: declaredSettings.length }, 'code version finalized');
  return { codeVersionId: final.id, digest: final.contentDigest!, attempt: final.attempt, testsPassed: final.testsPassed };
}

/**
 * Every website, folder, and program the rules found needs a reason the person can read, and a reason for
 * something the code does not use would mislead them. Code that must be rewritten, or could not be read, is
 * left to the checks, which do not let it run.
 */
async function assertAccessIsExplained(deps: FinalizeScriptToolDependencies, executionId: number, versionId: number, reasons: readonly AccessReason[]): Promise<void> {
  const answer = await deps.drafts.read(executionId, versionId);
  if (!answer || answer.findings.length > 0) return;
  const { missing, unused } = matchAccessReasons(answer.access, reasons);
  const list = (items: readonly Pick<AccessReason, 'kind' | 'target'>[]) => items.map(({ kind, target }) => `${kind} "${target}"`).join(', ');
  if (missing.length > 0) throw new ValidationError(`The script uses ${list(missing)}. Call finalize_script again with an entry in access for each one, with the same kind and target, saying in one plain sentence why the script needs it.`);
  if (unused.length > 0) throw new ValidationError(`access explains ${list(unused)}, but the script does not use ${unused.length === 1 ? 'it' : 'them'}. Leave ${unused.length === 1 ? 'it' : 'them'} out.`);
}

/** Settings and code must agree: a setting nothing reads would change nothing, and one that is not declared can never be changed. */
function assertSettingsAreRead(files: readonly CodeFileRow[], settings: readonly DeclaredSetting[]): void {
  const code = files.filter(({ role }) => role !== 'test').map(({ content }) => content).join('\n');
  const reads = code.includes(SETTINGS_ENV_NAME);
  if (reads && settings.length === 0) throw new ValidationError(`The script reads ${SETTINGS_ENV_NAME}, but declaredSettings is empty. Declare each setting it reads, or stop reading the variable.`);
  const unread = settings.filter(({ name }) => !reads || !new RegExp(`\\b${name}\\b`).test(code)).map(({ name }) => `"${name}"`);
  if (unread.length) throw new ValidationError(`No script reads ${unread.join(', ')} from ${SETTINGS_ENV_NAME}. Read each declared setting there by its name, with its default when it is absent, or do not declare it.`);
}

/** Seal an open draft that has files and use it; otherwise use the most recent sealed version. */
function chooseVersion(deps: FinalizeScriptToolDependencies, executionId: number): CodeVersionRow {
  const draft = deps.versions.findDraft(executionId);
  if (draft && deps.versions.listFiles([draft.id]).length > 0) {
    const sealed = deps.workspace.seal(executionId);
    deps.publish(executionId, sealedEvent(sealed));
    return sealed;
  }
  const latest = deps.versions.listByExecution(executionId).find(({ status }) => status !== 'draft' && status !== 'superseded');
  if (!latest) throw new ValidationError('There is no version to finalize yet. Write the script with write_script first.');
  return latest;
}

/**
 * A declared column must exist in at least one attached file — a typo the model can fix now.
 * Checked against the DISCLOSED columns only: the hint names columns back to the model, and a
 * column the degradation ladder left out of the approved payload must never be named to it.
 */
function assertColumnsExist(deps: FinalizeScriptToolDependencies, executionId: number, inputs: readonly DeclaredInput[]): void {
  const taskId = deps.executions.getById(executionId)?.taskId;
  const uploads = taskId === undefined ? [] : deps.uploads.listByTask(taskId);
  if (uploads.length === 0) return;
  const known = new Set(uploads.flatMap(({ id }) => {
    const source = deps.profiles.getDisclosureSource(id);
    return source ? buildDisclosurePayload(source.upload, source.profiles).tables.flatMap(({ columns }) => columns.map(({ name }) => name)) : [];
  }));
  const missing = inputs.flatMap(({ requiredColumns }) => requiredColumns.map(({ name }) => name)).filter((name) => !known.has(name));
  if (missing.length === 0) return;
  throw new ValidationError(`Declared input column${missing.length === 1 ? '' : 's'} ${missing.map((name) => `"${name}"`).join(', ')} ${missing.length === 1 ? 'is' : 'are'} not in any attached file. Columns that exist: ${[...known].map((name) => `"${name}"`).join(', ')}.`);
}
