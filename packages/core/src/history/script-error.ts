// The reason a generated script stopped, taken from its captured output.
//
// UNTRUSTED TEXT: the output comes from generated code and may quote cells of
// the person's file. It is for display on this computer only. Never put it in
// a prompt, and render it as text, never as markup.

/** The most of an error message shown outside the full output. */
const MESSAGE_MAX_CHARS = 300;
const EXCEPTION_LINE = /^((?:[A-Za-z_]\w*\.)*[A-Za-z_]\w*(?:Error|Exception|Exit|Interrupt|Iteration))(?::\s*(.*))?$/;
// eslint-disable-next-line no-control-regex -- terminal color and cursor sequences start with ESC
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

export interface ScriptError {
  /** A plain sentence when the kind of error has one, otherwise null. */
  readonly explanation: string | null;
  /** The error itself, for example `KeyError: 'region'`. */
  readonly message: string;
}

/** Remove terminal color and cursor sequences. @param text Captured output. @returns Readable text. */
export function stripTerminalCodes(text: string): string {
  return text.replace(ANSI, '');
}

/**
 * Find the error that stopped a Python script.
 *
 * @param stderr The script's captured error output.
 * @returns The last exception named in it, or null when it names none.
 * @example describeScriptError("Traceback …\nKeyError: 'region'")?.message // "KeyError: 'region'"
 */
export function describeScriptError(stderr: string | null): ScriptError | null {
  if (!stderr) return null;
  const line = stripTerminalCodes(stderr).split(/\r?\n/).map((entry) => entry.trimEnd()).filter((entry) => EXCEPTION_LINE.test(entry)).at(-1);
  if (!line) return null;
  const [, name, detail = ''] = EXCEPTION_LINE.exec(line)!;
  const message = line.length > MESSAGE_MAX_CHARS ? `${line.slice(0, MESSAGE_MAX_CHARS)}…` : line;
  const missing = name === 'KeyError' && detail !== '' && message === line;
  return { explanation: missing ? `The script looked for ${detail} in the data and could not find it.` : null, message };
}
