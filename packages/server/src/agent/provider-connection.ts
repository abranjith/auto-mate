/**
 * What the rest of the server may ask about the AI service (FEAT-116).
 *
 * The one real implementation is `adapters/pi/pi-connection.ts`. Tests and the
 * end-to-end journey inject a scripted one.
 */

import type {
  AgentAuthSelection, AgentAuthSource, ConnectionCheckResponse, ProviderCatalogEntryResponse, RemoveCredentialResponse,
  SignInMethod, SignInNotice, SignInQuestion,
} from '@automate/core';

/** One provider's configuration status. Contains no credential material by construction. */
export type ProviderCatalogEntry = ProviderCatalogEntryResponse;

/** A provider, a model, and whose sign-in to use. */
export interface ProviderSelection {
  readonly provider: string;
  readonly model: string;
  readonly auth: AgentAuthSelection;
}

/** A question without its id, which the sign-in service assigns. */
export type SignInPrompt = Omit<SignInQuestion, 'id'>;

/** What a sign-in needs from the outside while it runs. */
export interface SignInRequest {
  readonly provider: string;
  readonly method: SignInMethod;
  /** Ask the person. `signal` fires when the question is no longer needed. */
  readonly ask: (prompt: SignInPrompt, signal: AbortSignal) => Promise<string>;
  readonly announce: (notice: SignInNotice) => void;
  readonly signal: AbortSignal;
}

/** Answers to one sign-in with a key, tried but not saved. Held in memory only until the sign-in ends. */
export interface TriedKey {
  /** The model to start with, or null when the person has to pick. */
  readonly suggestedModel: string | null;
  /** Check the key without saving it. */
  check(model: string, signal: AbortSignal): Promise<ConnectionCheckResponse>;
  /** Save the key in Auto-Mate's own store. */
  save(signal: AbortSignal): Promise<void>;
}

/** Everything the server does with a provider besides running a task. */
export interface ProviderConnection {
  /** Every provider that offers a model, with its status and sign-in methods. Those with a credential come first. */
  catalog(auth: AgentAuthSelection, current: { readonly provider: string; readonly model: string } | null): Promise<readonly ProviderCatalogEntry[]>;
  /** Providers the person signed in to with Pi. Never reads a secret. */
  findPersonalSignIn(auth: AgentAuthSelection): Promise<readonly { readonly id: string; readonly label: string }[]>;
  /** The provider and model Pi would start with, using the managed store and the environment. */
  startingChoice(): Promise<{ readonly provider: string; readonly model: string } | null>;
  /** Where the credential of one provider comes from. */
  credentialSource(provider: string, auth: AgentAuthSelection): Promise<AgentAuthSource | 'unavailable'>;
  /** Send one very short message. A failure is a result, never an exception. */
  check(selection: ProviderSelection, signal?: AbortSignal): Promise<ConnectionCheckResponse>;
  /** Ask for a key and hold it in memory, unsaved. */
  tryKey(request: SignInRequest): Promise<TriedKey>;
  /** Sign in with an account. Pi saves it as the last step. */
  signInWithAccount(request: SignInRequest): Promise<void>;
  /** Remove a sign-in from Auto-Mate's own store. */
  removeCredential(provider: string): Promise<RemoveCredentialResponse>;
}
