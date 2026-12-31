/**
 * An invented provider inside the real Pi runtime (FEAT-116).
 *
 * The runtime, its credential file, its key resolution, and its sign-in are
 * Pi's own; only the company behind the provider is made up. Nothing here
 * reaches the network. It is not a test file, so several suites can use it.
 */

import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { fauxAssistantMessage, fauxProvider, type AuthInteraction, type OAuthCredential, type Provider } from '@earendil-works/pi-ai';
import type { ModelRuntimeFactory } from '../environment';

type Reply = ReturnType<typeof fauxAssistantMessage>;

/** What an invented provider does. */
export interface FakePiProviderOptions {
  readonly id?: string;
  readonly name?: string;
  readonly models?: readonly string[];
  readonly defaultModel?: string;
  /** Environment variable that supplies a key. */
  readonly envVar?: string;
  /** Replace the one-question key sign-in; null offers no key sign-in. */
  readonly keyLogin?: ((interaction: AuthInteraction & { signal: AbortSignal }) => Promise<{ type: 'api_key'; key?: string; env?: Record<string, string> }>) | null;
  /** Offer an account sign-in. */
  readonly oauthLogin?: (interaction: AuthInteraction & { signal: AbortSignal }, options?: { getDeviceId?: () => string; agentName?: string }) => Promise<OAuthCredential>;
  readonly refresh?: (credential: OAuthCredential) => Promise<OAuthCredential>;
  /** The reply to a request, given the key that authenticated it. */
  readonly reply?: (key: string | undefined, signal: AbortSignal | undefined) => Reply | Promise<Reply>;
}

/** An assistant reply that ends in an error, as Pi reports a failed request. */
export const errorReply = (errorMessage: string): Reply => fauxAssistantMessage('', { stopReason: 'error', errorMessage });
/** An ordinary reply. */
export const okReply = (): Reply => fauxAssistantMessage('OK');

/** An account credential. */
export function account(access: string, options: { readonly refresh?: string; readonly expires?: number } = {}): OAuthCredential {
  return { type: 'oauth', access, refresh: options.refresh ?? 'refresh-token-1234567890', expires: options.expires ?? Date.now() + 3_600_000 };
}

/** The key sign-in most providers have: one secret question. */
async function oneQuestion(interaction: AuthInteraction & { signal: AbortSignal }) {
  return { type: 'api_key' as const, key: await interaction.prompt({ type: 'secret', message: 'Enter Acme API key' }) };
}

/** Build one invented provider. @param options What it offers and how it replies. @returns A provider Pi can register. @example fakePiProvider({ id: 'acme' }) */
export function fakePiProvider(options: FakePiProviderOptions = {}): Provider {
  const id = options.id ?? 'acme';
  const faux = fauxProvider({ provider: id, api: `faux-${id}`, models: (options.models ?? ['acme-small', 'acme-large']).map((model) => ({ id: model, name: model.toUpperCase() })) });
  const answer = (_context: unknown, request: { apiKey?: string; signal?: AbortSignal } | undefined) => {
    faux.appendResponses([answer]);
    return options.reply?.(request?.apiKey, request?.signal) ?? okReply();
  };
  faux.setResponses([answer]);
  const { envVar } = options;
  return {
    ...faux.provider,
    id,
    name: options.name ?? 'Acme AI',
    ...(options.defaultModel ? { getDefaultModelId: () => options.defaultModel } : {}),
    auth: {
      apiKey: {
        name: 'Acme API key',
        ...(options.keyLogin === null ? {} : { login: options.keyLogin ?? oneQuestion }),
        resolve: async ({ ctx, credential }) => {
          if (credential?.key) return { auth: { apiKey: credential.key }, source: 'stored credential' };
          const value = envVar ? await ctx.env(envVar) : undefined;
          return value ? { auth: { apiKey: value }, source: envVar! } : undefined;
        },
      },
      ...(options.oauthLogin ? {
        oauth: {
          name: 'Acme account', loginLabel: 'Sign in with Acme', login: options.oauthLogin,
          refresh: options.refresh ?? ((credential) => Promise.resolve(credential)),
          toAuth: (credential) => Promise.resolve({ apiKey: credential.access }),
        },
      } : {}),
    },
  } as Provider;
}

/**
 * A runtime factory that adds invented providers to the real Pi runtime.
 *
 * @param providers The providers to add.
 * @returns The factory, for the adapter's `createModelRuntime` seam.
 * @example new PiConnection({ ...paths, createModelRuntime: runtimeWith(fakePiProvider()) })
 */
export function runtimeWith(...providers: readonly Provider[]): ModelRuntimeFactory {
  return async (options) => {
    const runtime = await ModelRuntime.create(options);
    // Registration refreshes in the background and does not wait for it. Capturing
    // that work lets it finish first, so the status read afterwards is settled.
    const refresh = runtime.refresh.bind(runtime);
    const background: Promise<unknown>[] = [];
    runtime.refresh = (refreshOptions) => { const work = refresh(refreshOptions); background.push(work); return work; };
    for (const provider of providers) runtime.registerNativeProvider(provider);
    await Promise.all(background);
    runtime.refresh = refresh;
    await runtime.getAvailable();
    return runtime;
  };
}
