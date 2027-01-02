import type { AgentToolDefinition } from '@automate/core';
import { createFinalizeScriptTool, type FinalizeScriptToolDependencies } from './tools/finalize-script-tool';
import { createRequestLibraryTool } from './tools/request-library-tool';
import { createRunTestsTool, type RunTestsToolDependencies } from './tools/run-tests-tool';
import { createWriteScriptTool } from './tools/write-script-tool';
import { createWriteTestTool } from './tools/write-test-tool';
import type { LibraryRequests } from './library-requests';

export type GenerationToolsDependencies = RunTestsToolDependencies & FinalizeScriptToolDependencies & { readonly maxScriptBytes?: number; readonly libraries: Pick<LibraryRequests, 'request'> };

/** The five application-owned generation tools, built once and shared by every run. */
export class GenerationTools {
  readonly writeScript: AgentToolDefinition;
  readonly writeTest: AgentToolDefinition;
  readonly runTests: AgentToolDefinition;
  readonly finalizeScript: AgentToolDefinition;
  readonly requestLibrary: AgentToolDefinition;

  constructor(deps: GenerationToolsDependencies) {
    this.writeScript = createWriteScriptTool(deps, deps.maxScriptBytes) as AgentToolDefinition;
    this.writeTest = createWriteTestTool(deps, deps.maxScriptBytes) as AgentToolDefinition;
    this.runTests = createRunTestsTool(deps) as AgentToolDefinition;
    this.finalizeScript = createFinalizeScriptTool(deps) as AgentToolDefinition;
    this.requestLibrary = createRequestLibraryTool(deps) as AgentToolDefinition;
  }

  /** In registration order. With `request_clarification`, exactly six tools reach the provider. */
  all(): readonly AgentToolDefinition[] {
    return [this.writeScript, this.writeTest, this.runTests, this.finalizeScript, this.requestLibrary];
  }
}
