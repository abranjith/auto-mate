import { ClarificationInvalidAnswerError, PreflightDecisionRequiredError, classifyFindings, type Finding, type PreflightDecision } from '@automate/core';
import type { ClarificationRepository, ClarificationTransaction, NewQuestion } from '../db/repositories/clarification-repository';
import type { UploadProfileRepository } from '../db/repositories/upload-profile-repository';

/** Pick one finding's answer and say where it came from. An earlier answer that no longer fits an optional question gives way to its default. */
function resolveAnswer(finding: Finding, submitted: string | undefined, seeded: string | undefined, required: boolean): Required<Pick<NewQuestion, 'answer' | 'answerSource'>> {
  const offered = (value: string | undefined): value is string => finding.options.some((option) => option.value === value);
  if (offered(submitted)) return { answer: submitted, answerSource: 'user' };
  if (submitted === undefined && offered(seeded)) return { answer: seeded, answerSource: 'seeded' };
  if (submitted === undefined && !required) return { answer: finding.proposedDefault, answerSource: 'default' };
  throw new ClarificationInvalidAnswerError(`Choose one of ${finding.options.map(({ value }) => value).join(', ')} for ${finding.question}`);
}

/** Recomputes pre-flight findings server-side and persists resolved choices. */
export class PreflightService {
  constructor(private readonly profiles: UploadProfileRepository, private readonly clarifications: ClarificationRepository, private readonly maxDecisions?: number) {}

  /**
   * Answer every question the files raise. The person must answer the required ones; the others
   * use what they chose, then an answer kept from an earlier run, then the proposed default.
   * @returns One answered question per finding, ready to store.
   * @throws PreflightDecisionRequiredError when a required choice is missing; ClarificationInvalidAnswerError for an unknown key or an option that was not offered.
   */
  resolveDecisions(uploadIds: readonly number[], submitted: readonly PreflightDecision[], priorTaskId?: number, seededAnswers?: ReadonlyMap<string, string>): readonly NewQuestion[] {
    const { required, demoted } = classifyFindings(uploadIds.flatMap((id) => this.profiles.getDisclosureSource(id)?.profiles ?? []), { maxDecisions: this.maxDecisions });
    const findings = [...required, ...demoted];
    const known = new Map(findings.map((finding) => [finding.findingKey, finding]));
    for (const decision of submitted) if (!known.has(decision.findingKey)) throw new ClarificationInvalidAnswerError(`Decision ${decision.findingKey} is not a pre-flight choice for these files.`);
    const submittedMap = new Map(submitted.map((item) => [item.findingKey, item.choice]));
    const seeded = new Map([...(priorTaskId === undefined ? [] : this.clarifications.priorAnswersForTask(priorTaskId)), ...(seededAnswers ?? [])]);
    const missing = required.filter((finding) => !submittedMap.has(finding.findingKey) && !seeded.has(finding.findingKey));
    if (missing.length) throw new PreflightDecisionRequiredError(missing.map(({ question }) => question));
    const isRequired = new Set(required);
    return findings.map((finding) => {
      const { answer, answerSource } = resolveAnswer(finding, submittedMap.get(finding.findingKey), seeded.get(finding.findingKey), isRequired.has(finding));
      return { findingKey: finding.findingKey, impact: finding.impact, promptText: finding.question, rationale: finding.rationale, options: finding.options, proposedDefault: finding.proposedDefault, answer, answerSource };
    });
  }

  persist(executionId: number, questions: readonly NewQuestion[], transaction?: ClarificationTransaction): void { if (questions.length) this.clarifications.open({ executionId, source: 'preflight', status: 'answered', questions }, transaction); }
}
