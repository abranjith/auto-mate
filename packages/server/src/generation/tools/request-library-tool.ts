import { Type } from '@sinclair/typebox';
import { MAX_LIBRARIES_PER_REQUEST, MAX_LIBRARY_REASON_CHARS, type AgentToolDefinition } from '@automate/core';
import type { LibraryRequests } from '../library-requests';
import { assertNotFinal, executionIdOf, type GenerationToolDependencies } from './tool-context';

export const RequestLibraryArgsSchema = Type.Object({
  libraries: Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { minItems: 1, maxItems: MAX_LIBRARIES_PER_REQUEST }),
  reason: Type.String({ minLength: 1, maxLength: MAX_LIBRARY_REASON_CHARS }),
});

/** Build the `request_library` tool: the only way a task gets a library that is not included. */
export function createRequestLibraryTool(deps: Pick<GenerationToolDependencies, 'versions'> & { readonly libraries: Pick<LibraryRequests, 'request'> }): AgentToolDefinition<typeof RequestLibraryArgsSchema> {
  return {
    name: 'request_library',
    description: `Ask for Python libraries that are not installed, by their exact PyPI names, at most ${MAX_LIBRARIES_PER_REQUEST} at once. Use it only when the task cannot reasonably be done with the installed packages, and ask before writing code that imports them. In reason, say in one plain sentence, for someone who is not a programmer, what the task needs them for; the person may read it and decide. The application checks each library and may refuse it, and the person may say no. Only libraries named in the answer can be imported.`,
    parameters: RequestLibraryArgsSchema,
    execute: async (args, context) => {
      const executionId = executionIdOf(context);
      assertNotFinal(deps.versions, executionId);
      return deps.libraries.request(executionId, context.callId, args.libraries, args.reason);
    },
  };
}
