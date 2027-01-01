/**
 * An in-memory double for the safeguard checker (FEAT-118). It ships beside
 * the code, like `FakePythonRunner`, because several suites share it, and it
 * is typed against the real interface, so a change there breaks its build.
 */

import type { AccessEntry, SafeguardFinding, SafeguardRule } from '@automate/core';
import type { SafeguardCheck, SafeguardFile, SafeguardResult } from '../safeguard-checker';

/** One scripted answer; an empty one means the code is clean. */
export interface FakeSafeguardAnswer {
  readonly findings?: readonly SafeguardFinding[];
  readonly overflow?: number;
  readonly access?: readonly AccessEntry[];
  /** Rejects instead, as an unavailable checker does. */
  readonly error?: Error;
  /** Keeps the check pending until released or aborted. */
  readonly waitUntil?: Promise<void>;
}
export type FakeSafeguardScript = readonly FakeSafeguardAnswer[] | ((files: readonly SafeguardFile[], call: number) => FakeSafeguardAnswer);

/** Answers from a list in order, or from a function; allows everything by default. */
export class FakeSafeguard implements SafeguardCheck {
  readonly calls: (readonly SafeguardFile[])[] = [];
  constructor(private readonly script: FakeSafeguardScript = []) {}

  async check(files: readonly SafeguardFile[], signal: AbortSignal): Promise<SafeguardResult> {
    const call = this.calls.push(files) - 1;
    const answer = (typeof this.script === 'function' ? this.script(files, call) : this.script[call]) ?? {};
    if (answer.waitUntil) await Promise.race([answer.waitUntil, new Promise<void>((resolve) => { if (signal.aborted) resolve(); else signal.addEventListener('abort', () => resolve(), { once: true }); })]);
    if (signal.aborted) return { status: 'aborted' };
    if (answer.error) throw answer.error;
    return { status: 'checked', findings: answer.findings ?? [], overflow: answer.overflow ?? 0, access: answer.access ?? [] };
  }
}

/** A script that blocks every file containing `text`, reporting the line it is on. */
export function blockText(text: string, rule: SafeguardRule = 'other_program', name: string | null = 'subprocess'): FakeSafeguardScript {
  return (files) => ({ findings: files.flatMap((file) => { const line = file.content.split('\n').findIndex((item) => item.includes(text)); return line < 0 ? [] : [{ path: file.path, line: line + 1, column: 1, rule, name }]; }) });
}
