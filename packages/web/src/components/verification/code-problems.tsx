import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ERROR_CODES, describeSafeguardFinding, findAnotherWay, safeguardRulesOf, type ConversationEvent, type ExecutionSummary, type SafeguardRule } from '@automate/core';
import { getCodeVersion } from '../../api/generation-queries';
import { getVerification } from '../../api/verification-queries';
import { ds } from '../../design-system/tokens';
import { CodeFileView } from '../generation/code-file-view';

/** Problems listed before the person asks for the rest. */
const SHOWN_AT_FIRST = 20;
/** One place in the code that broke a rule, in the application's words. */
export interface CodeProblem { readonly message: string; readonly path: string | null; readonly line: number | null }
/** Why code was refused, and where the code is. */
export interface RefusedCode { readonly problems: readonly CodeProblem[]; readonly codeVersionId: number | null; /** The words that ask for another way. */ readonly anotherWay: string }

type TestRun = Extract<ConversationEvent, { type: 'test_run_finished' }>;
type Sealed = Extract<ConversationEvent, { type: 'code_version_sealed' }>;
const RAN_OUT: readonly (string | undefined)[] = [ERROR_CODES.GENERATION_ATTEMPTS_EXHAUSTED, ERROR_CODES.CODE_VERSION_NOT_FINAL];

/** What the last attempt broke, when the AI stopped on code that was refused. */
function refusedWhileWriting(events: readonly ConversationEvent[]): RefusedCode | null {
  const last = events.filter((event): event is TestRun => event.type === 'test_run_finished' && event.outcome !== 'refused').at(-1);
  if (last?.outcome !== 'blocked' || !last.safeguardFindings?.length) return null;
  const sealed = events.filter((event): event is Sealed => event.type === 'code_version_sealed' && event.attempt === last.attempt).at(-1);
  return { problems: last.safeguardFindings.map((finding) => ({ message: describeSafeguardFinding(finding), path: finding.path, line: finding.line })), codeVersionId: sealed?.codeVersionId ?? null, anotherWay: findAnotherWay(last.safeguardRules ?? []) };
}

/**
 * Read which rules stopped a run, from its last attempt or from its checks.
 *
 * @param execution The run.
 * @param events Its transcript.
 * @returns What was refused, or null when the run ended for another reason.
 * @example const refused = useRefusedCode(execution, events);
 */
export function useRefusedCode(execution: ExecutionSummary, events: readonly ConversationEvent[]): RefusedCode | null {
  const atChecks = execution.status === 'failed' && execution.error?.code === ERROR_CODES.SAFEGUARD_BLOCKED && events.some((event) => event.type === 'verification_finished');
  const { data: report } = useQuery({ queryKey: ['verification-report', execution.id], queryFn: () => getVerification(execution.id), enabled: atChecks });
  if (execution.status !== 'failed') return null;
  if (RAN_OUT.includes(execution.error?.code)) return refusedWhileWriting(events);
  const findings = atChecks ? report?.findings.filter(({ checkKey }) => checkKey === 'safeguard') ?? [] : [];
  if (!report || findings.length === 0) return null;
  return { problems: findings.map(({ message, filePath, line }) => ({ message, path: filePath, line })), codeVersionId: report.codeVersionId, anotherWay: findAnotherWay(safeguardRulesOf(findings.map(({ ruleCode }) => ({ rule: ruleCode as SafeguardRule })))) };
}

/** The file a problem is in, with its line marked. */
function ProblemCode({ codeVersionId, path, line }: { readonly codeVersionId: number; readonly path: string; readonly line: number | null }) {
  const code = useQuery({ queryKey: ['code-version', codeVersionId], queryFn: () => getCodeVersion(codeVersionId) });
  if (code.isError) return <p role="alert">The code could not be loaded.</p>;
  const file = code.data?.files.find((item) => item.path === path);
  return file ? <CodeFileView key={`${path}:${line}`} file={file} markedLine={line} /> : <p className={ds.hint}>{code.data ? 'That file is no longer stored.' : 'Loading the code…'}</p>;
}

/** Every place that broke a rule, in plain words, each with a way to see that line. */
export function CodeProblems({ refused: { problems, codeVersionId } }: { readonly refused: RefusedCode }) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<{ path: string; line: number | null } | null>(null);
  const shown = all ? problems : problems.slice(0, SHOWN_AT_FIRST);
  return <div className={ds.stackTight}>
    <ul className={ds.bullets} aria-label="What the code tried to do">{shown.map(({ message, path, line }, index) => <li key={index} className={ds.wrapText}>{message}
      {path === null ? null : <> {codeVersionId === null ? <span className={ds.source}>{place(path, line)}</span> : <button type="button" className={ds.linkButton} onClick={() => setOpen({ path, line })}>{place(path, line)}</button>}</>}
    </li>)}</ul>
    {all || problems.length <= SHOWN_AT_FIRST ? null : <div><button type="button" className={ds.btnPlain} onClick={() => setAll(true)}>Show all {problems.length}</button></div>}
    {open && codeVersionId !== null ? <ProblemCode codeVersionId={codeVersionId} path={open.path} line={open.line} /> : null}
  </div>;
}

/** "main.py, line 12". */
const place = (path: string, line: number | null): string => `${path}${line === null ? '' : `, line ${line}`}`;
