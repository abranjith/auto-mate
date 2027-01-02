// One way to ask an outside service for JSON (FEAT-123): a fixed host, a
// generic client name, a time limit, a size limit, and no redirects. Requests
// carry library names and versions and nothing else. Replies are untrusted:
// callers check the shape, and never log or show the text.

import { LibraryCheckUnavailableError } from '@automate/core';

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;
export interface ServiceRequestOptions { readonly fetch?: FetchFn; readonly timeoutMs?: number; readonly maxBytes?: number }

const TIMEOUT_MS = 10_000;
/** A very large project's PyPI record is a few megabytes. */
const MAX_BYTES = 32 * 1_048_576;
const CLIENT = 'library-check/1.0';

/** Asks one service. Any answer that is not usable becomes the same error, which names the service. */
export class ServiceRequest {
  constructor(private readonly service: 'PyPI' | 'OSV', private readonly options: ServiceRequestOptions = {}) {}

  /**
   * Get JSON, or null when the service says there is no such thing (404).
   * @throws LibraryCheckUnavailableError for any other status, a slow or oversized reply, or text that is not JSON. The caller's own cancellation is rethrown as it is.
   */
  async json(url: string, signal: AbortSignal, body?: unknown): Promise<unknown> {
    signal.throwIfAborted();
    const limit = AbortSignal.any([signal, AbortSignal.timeout(this.options.timeoutMs ?? TIMEOUT_MS)]);
    try {
      const response = await (this.options.fetch ?? fetch)(url, { method: body === undefined ? 'GET' : 'POST', headers: { Accept: 'application/json', 'User-Agent': CLIENT, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), redirect: 'error', signal: limit });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`status ${response.status}`);
      return JSON.parse(await this.text(response));
    } catch (cause) {
      signal.throwIfAborted();
      throw new LibraryCheckUnavailableError(this.service, cause);
    }
  }

  /** Read the reply, giving up once it is larger than any real one. */
  private async text(response: Response): Promise<string> {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body ?? []) {
      size += chunk.byteLength;
      if (size > (this.options.maxBytes ?? MAX_BYTES)) throw new Error('reply too large');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
  }
}
