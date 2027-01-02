import { RevisionIntegrityError, TemplateChangedError, TemplateNotFoundError, TemplateRevisionNotFoundError, ValidationError, parseDeclaredSettings, parseStatedAssumptions, type DeclaredInput, type DeclaredOutput, type InputContract, type UpdateTemplateRequest } from '@automate/core';
import type { Logger } from 'pino';
import type { DatabaseConnection } from '../db/client';
import type { RevisionInput, TemplateDetails, TemplateRepository, TemplateRevisionFileRow, TemplateRevisionRow, TemplateRow } from '../db/repositories/template-repository';
import type { SavedApprovals } from './saved-approvals';

export interface TemplateEditDependencies { readonly connection: DatabaseConnection; readonly templates: TemplateRepository; readonly saved: Pick<SavedApprovals, 'copy'>; readonly logger: Pick<Logger, 'info'>; readonly now?: () => Date }

/** The person's own wording, or null when it is blank or says what the request already says. */
function editedDescription(typed: string | null, request: string): string | null {
  const text = typed?.trim() ?? '';
  return text === '' || text === request.trim() ? null : text;
}

/** Everything a revision holds, as a new revision that names where it came from. */
function copyOf(source: TemplateRevisionRow, files: readonly TemplateRevisionFileRow[]): RevisionInput {
  return {
    sourceExecutionId: null, restoredFromRevisionNumber: source.revisionNumber,
    contentDigest: source.contentDigest, entrypoint: source.entrypoint, summary: source.summary, note: source.note,
    declaredInputs: JSON.parse(source.declaredInputs) as DeclaredInput[], declaredOutputs: JSON.parse(source.declaredOutputs) as DeclaredOutput[],
    inputContract: JSON.parse(source.inputContract) as InputContract,
    runtimeFingerprint: source.runtimeFingerprint, runtimeDetail: JSON.parse(source.runtimeDetail) as unknown, readsWallClock: source.readsWallClock,
    assumptions: parseStatedAssumptions(source.assumptions), declaredSettings: parseDeclaredSettings(source.declaredSettings), accessReasons: source.accessReasons, librarySetId: source.librarySetId,
    files: files.map(({ path, role, content }) => ({ path, role: role as 'script' | 'test' | 'support', content })),
  };
}

/** Changes a saved task without an AI: how it is described, and which revision is the newest. */
export class TemplateEditService {
  constructor(private readonly deps: TemplateEditDependencies) {}

  /** Change only the given fields. Revisions, past runs, and the original request stay as they are. */
  edit(templateId: number, request: UpdateTemplateRequest): TemplateRow {
    const template = this.deps.templates.getById(templateId);
    if (!template) throw new TemplateNotFoundError(templateId);
    const details: TemplateDetails = {
      ...(request.name === undefined ? {} : { name: request.name.trim() }),
      ...(request.description === undefined ? {} : { editedDescription: editedDescription(request.description, template.description) }),
      ...(request.manualMinutes === undefined ? {} : { manualMinutes: request.manualMinutes }),
    };
    const updated = this.deps.templates.updateDetails(templateId, details, (this.deps.now ?? (() => new Date()))());
    this.deps.logger.info({ templateId, fields: Object.keys(request) }, 'saved task edited');
    return updated;
  }

  /**
   * Append a copy of an earlier revision as the newest one. Nothing is rewritten or removed.
   * @param expectedCurrentNumber The newest revision the person was looking at when they chose.
   */
  restore(templateId: number, revisionId: number, expectedCurrentNumber: number): TemplateRevisionRow {
    const restored = this.deps.connection.db.transaction((tx) => {
      const current = this.deps.templates.getCurrentRevision(templateId);
      if (!current) throw new TemplateNotFoundError(templateId);
      const source = this.deps.templates.getRevision(revisionId);
      if (!source || source.templateId !== templateId) throw new TemplateRevisionNotFoundError(revisionId);
      if (current.revisionNumber !== expectedCurrentNumber) throw new TemplateChangedError();
      if (source.id === current.id) throw new ValidationError('This revision is already the one in use.');
      const files = this.deps.templates.listFiles(source.id);
      if (!files.length) throw new RevisionIntegrityError();
      const copy = this.deps.templates.appendRevision(tx, templateId, copyOf(source, files));
      this.deps.saved.copy(tx, source.id, copy.id);
      return copy;
    });
    this.deps.logger.info({ templateId, fromRevision: restored.restoredFromRevisionNumber, toRevision: restored.revisionNumber }, 'saved task revision restored');
    return restored;
  }
}
