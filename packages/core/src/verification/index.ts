// Verification barrel (FEAT-107). Pure, browser-safe logic only: no Node
// built-ins, no I/O, no provider SDK.
export { VERIFICATION_TIMEOUT_MS, LINT_TIMEOUT_MS, SECURITY_TIMEOUT_MS, SAFEGUARD_TIMEOUT_MS, MAX_RUN_OUTPUT_BYTES, MAX_REVIEW_FEEDBACK_CHARS, MAX_FINDINGS_PER_CHECK } from './limits';
export { CHECK_KEYS, CHECK_STATUSES, FINDING_SEVERITIES, FINDING_CONFIDENCES, VERIFICATION_STATUSES, summarizeVerification } from './verification';
export type { CheckKey, CheckStatus, FindingSeverity, FindingConfidence, VerificationStatus, VerificationFindingView, VerificationCheckView, VerificationRunView } from './verification';
export { BLOCKING_CHECK_KEYS, BLOCKING_RUFF_RULE_PREFIXES, BLOCKING_RUFF_RULE_CODES, BLOCKING_BANDIT_SEVERITY, BLOCKING_BANDIT_CONFIDENCE, isBlockingFinding, isBlockingCheck, decideGate } from './gate-policy';
export type { PolicyFinding, PolicyCheck, GateDecision } from './gate-policy';
export { ACCESS_RULES_VERSION, SAFEGUARD_RULES, PILOT_RULES, UNRESTRICTED_RUN_NOTICE, UNRESTRICTED_RUN_REMINDER, describeSafeguardFinding, describeSafeguardRule, earlierRulesNote, findAnotherWay, safeguardInstruction, safeguardRulesOf } from './safeguard';
export type { SafeguardFinding, SafeguardRule } from './safeguard';
export { CHECKER_PACKAGE_PREFIX, computeRuntimeFingerprint, describeRuntimeChange, describeRuntime, normalizeRuntimeDetail } from './runtime-fingerprint';
export type { RuntimeDetail, RuntimePackage } from './runtime-fingerprint';
export { RUN_INTENT_CAVEATS, buildIntentDigest } from './run-intent';
export type { RunIntent, RunIntentInput, RunIntentOutput, RunIntentCheck } from './run-intent';
export { ASSUMPTION_SOURCES, MAX_ASSUMPTION_CHARS, MAX_STATED_ASSUMPTIONS, cleanStatedAssumptions, describeAssumptionSource, parseStatedAssumptions, orderAssumptions } from './assumptions';
export type { Assumption, AssumptionSource } from './assumptions';
export { evaluateApproval } from './approval';
export type { ApprovalView, RequiredApproval, ApprovalStaleness } from './approval';
export { parseOutputManifest, parseScriptAccount, reconcileOutputs, isPlainFilename, MAX_ACCOUNT_NOTES, MAX_ACCOUNT_NOTE_CHARS } from './manifest';
export type { OutputManifest, ManifestEntry, OutputReconciliation } from './manifest';
export { REVIEW_VERDICTS, feedbackProblem } from './review';
export type { ReviewVerdict, ReviewDecision } from './review';
export { ACCESS_ACTIONS, ACCESS_KINDS, ACCESS_NOT_RECORDED, AccessEntrySchema, AccessListSchema, AccessReasonSchema, MAX_ACCESS_ENTRIES, MAX_ACCESS_REASON_CHARS, MAX_ACCESS_TARGET_CHARS, NO_ACCESS_BUT_LIBRARIES, NO_ACCESS_SENTENCE, askForAnotherWay, describeAccess, listInWords, matchAccessReasons, nameAccess, parseAccess, parseAccessReasons, ShownAccessSchema, showAccess } from './access';
export type { AccessAction, AccessEntry, AccessKind, AccessReason, ShownAccess } from './access';
