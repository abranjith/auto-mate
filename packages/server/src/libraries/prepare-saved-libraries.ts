import { AutoMateError, type UnnumberedConversationEvent } from '@automate/core';
import type { LibrarySetRepository } from '../db/repositories/library-set-repository';
import type { RuntimeProvisioner } from '../execution/runtime-provisioner';

export interface PrepareSavedLibrariesDependencies {
  readonly sets: Pick<LibrarySetRepository, 'getById'>;
  readonly provisioner: Pick<RuntimeProvisioner, 'ensureRuntime' | 'getReadiness'>;
  readonly publish: (executionId: number, event: UnnumberedConversationEvent) => void;
}
/** Makes sure that a saved task's added libraries are on disk before it starts. */
export type PrepareSavedLibraries = (executionId: number, librarySetId: number | null, signal: AbortSignal) => Promise<void>;

/**
 * Build a missing environment again from its stored lock, and show that in the
 * run's steps. Exactly the same versions come back, so nothing is asked.
 * @returns A function that throws the provisioner's error when it cannot be built, which names the service that did not answer.
 */
export function prepareSavedLibraries(deps: PrepareSavedLibrariesDependencies): PrepareSavedLibraries {
  return async (executionId, librarySetId, signal) => {
    if (librarySetId === null || deps.provisioner.getReadiness('script', librarySetId).ready) return;
    const libraries = [...deps.sets.getById(librarySetId)?.requested ?? []];
    const step = (name: 'adding' | 'added' | 'failed', reason: string | null = null) => deps.publish(executionId, { type: 'library_step', step: name, libraries, reason, at: new Date().toISOString() });
    step('adding');
    try { await deps.provisioner.ensureRuntime('script', signal, librarySetId); }
    catch (cause) {
      if (!signal.aborted) step('failed', cause instanceof AutoMateError ? cause.message : null);
      throw cause;
    }
    step('added');
  };
}
