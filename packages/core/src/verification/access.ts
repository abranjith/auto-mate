// ---------------------------------------------------------------------------
// What generated code uses outside its own folders (FEAT-123).
//
// The application reads this from the code, without AI, and shows it before a
// person approves a run. Every sentence about access is written here and
// nowhere else. A `target` is text from the generated code: untrusted, shown
// as plain text, and never logged, because it can name a person's folders.
//
// THIS IS NOT A BOUNDARY. It lists what the rules could read. Code that gets
// past them, and code inside a library, has the person's own access.
// ---------------------------------------------------------------------------

import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';

/** The kinds of access, in the order people see them. */
export const ACCESS_KINDS = ['website', 'folder', 'program'] as const;
export type AccessKind = (typeof ACCESS_KINDS)[number];
/** What code may do with them, in the order the words are joined. */
export const ACCESS_ACTIONS = ['gets', 'sends', 'reads', 'changes', 'deletes', 'starts'] as const;
export type AccessAction = (typeof ACCESS_ACTIONS)[number];
/** Characters kept of a target. */
export const MAX_ACCESS_TARGET_CHARS = 200;
/** Places listed in one version. Code that names more is refused, because nobody could review the list. */
export const MAX_ACCESS_ENTRIES = 100;

/** One website, folder, or program, and where the code uses it. */
export const AccessEntrySchema = Type.Object({
  kind: Type.Union(ACCESS_KINDS.map((kind) => Type.Literal(kind))),
  target: Type.String({ minLength: 1, maxLength: MAX_ACCESS_TARGET_CHARS }),
  actions: Type.Array(Type.Union(ACCESS_ACTIONS.map((action) => Type.Literal(action))), { minItems: 1, maxItems: ACCESS_ACTIONS.length }),
  places: Type.Array(Type.Object({ path: Type.String(), line: Type.Integer({ minimum: 1 }) }), { maxItems: 20 }),
});
export const AccessListSchema = Type.Array(AccessEntrySchema, { maxItems: MAX_ACCESS_ENTRIES });
export type AccessEntry = Static<typeof AccessEntrySchema>;

/** One entry as a person sees it, with the AI's reason. Both `target` and `reason` are untrusted text. */
export interface ShownAccess extends AccessEntry {
  /** Why the code needs it, in the AI's words. `null` when it gave none. */
  readonly reason: string | null;
}

/** Shown when the rules found nothing outside the run's own folders. */
export const NO_ACCESS_SENTENCE = 'Only your attached files. Auto-Mate found no websites, other folders, other programs, or added libraries.';
/** Shown under the added libraries when the code itself uses nothing else. */
export const NO_ACCESS_BUT_LIBRARIES = 'Besides your attached files, Auto-Mate found no websites, other folders, or other programs in the code.';
/** Shown for a run made before access was recorded. */
export const ACCESS_NOT_RECORDED = 'What this code uses was not recorded, because the run is older than this check.';

const PHRASES: Readonly<Record<AccessAction, string>> = { gets: 'gets information', sends: 'sends information', reads: 'reads files', changes: 'changes files', deletes: 'deletes files', starts: 'starts this program' };
const UNENCRYPTED = /^(?:http|ftp|ws):\/\//i;
const VISIBLE_SCHEME = /^(?:http|ftp|ws):\/\//i;

/**
 * Join phrases the way a sentence does.
 *
 * @param items The phrases.
 * @returns "a", "a and b", or "a, b, and c".
 * @example listInWords(['a', 'b']) // 'a and b'
 */
export function listInWords(items: readonly string[]): string {
  if (items.length <= 2) return items.join(' and ');
  return `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}`;
}

/**
 * Name a target the way a person would.
 *
 * @param entry The kind and the target as the rules recorded it.
 * @returns Plain text. Part of it comes from the generated code, so render it as text.
 * @example nameAccess({ kind: 'folder', target: '~/Downloads' }) // 'Downloads in your home folder'
 */
export function nameAccess(entry: Pick<AccessEntry, 'kind' | 'target'>): string {
  if (entry.kind === 'website') return entry.target.replace(VISIBLE_SCHEME, '');
  if (entry.kind === 'program') return entry.target;
  if (entry.target === '~') return 'Your whole home folder';
  const inHome = /^~[\\/](.+)$/.exec(entry.target);
  if (inHome) return `${inHome[1]} in your home folder`;
  return entry.target.replace(/^%TEMP%/, "Your computer's temporary folder");
}

/**
 * Say what the code does with one target, and what that means for the person.
 *
 * @param entry What the rules found.
 * @returns Sentences that complete "**target**: …". They contain no text from the code.
 * @example describeAccess({ kind: 'website', target: 'api.example.com', actions: ['gets'] })
 */
export function describeAccess(entry: Pick<AccessEntry, 'kind' | 'target' | 'actions'>): string {
  const does = listInWords(ACCESS_ACTIONS.filter((action) => entry.actions.includes(action)).map((action) => PHRASES[action]));
  if (entry.kind === 'website') return `${does}. This site could receive data from your files.${UNENCRYPTED.test(entry.target) ? ' The connection is not encrypted.' : ''}`;
  if (entry.kind === 'folder') return `${does}. These are your real files, not copies.`;
  return `${does}. Auto-Mate can't see what it does.`;
}

/**
 * Word the request for another way, for the person to edit before sending.
 *
 * @param access What the code used.
 * @returns One sentence, or an empty string when there was nothing to avoid.
 * @example askForAnotherWay([{ kind: 'website', target: 'api.example.com' }]) // 'Do this without using api.example.com.'
 */
export function askForAnotherWay(access: readonly Pick<AccessEntry, 'kind' | 'target'>[]): string {
  if (access.length === 0) return '';
  const names = access.map((entry) => { const name = nameAccess(entry); return entry.kind === 'folder' && entry.target.startsWith('~') ? name.replace(/^Your/, 'your') : name; });
  return `Do this without using ${listInWords(names)}.`;
}

/**
 * Read a stored access list.
 *
 * @param stored JSON written by the application, or null.
 * @returns The entries, or `null` when none were recorded or the text is damaged. A damaged list is never read as "nothing".
 * @example parseAccess('[]') // []
 */
export function parseAccess(stored: string | null | undefined): AccessEntry[] | null {
  if (stored === null || stored === undefined) return null;
  try {
    const parsed: unknown = JSON.parse(stored);
    return Value.Check(AccessListSchema, parsed) ? parsed : null;
  } catch { return null; }
}

/** The form in which reasons and access are matched: the kind, and the target without case. */
const accessKey = (entry: Pick<AccessEntry, 'kind' | 'target'>) => `${entry.kind} ${entry.target.toLowerCase()}`;

/** Characters in one reason. */
export const MAX_ACCESS_REASON_CHARS = 300;
/** Why the code needs one target, in the AI's words. */
export const AccessReasonSchema = Type.Object({
  kind: Type.Union(ACCESS_KINDS.map((kind) => Type.Literal(kind)), { description: 'What it is.' }),
  target: Type.String({ minLength: 1, maxLength: MAX_ACCESS_TARGET_CHARS, description: 'Exactly as write_script or an error message names it, for example "api.example.com".' }),
  reason: Type.String({ minLength: 1, maxLength: MAX_ACCESS_REASON_CHARS, description: 'Why the script needs it, in one short, plain sentence for a non-programmer. The person reads it before approving the run.' }),
}, { additionalProperties: false });
export type AccessReason = Static<typeof AccessReasonSchema>;
/** One entry with its reason, as an approval shows it. */
export const ShownAccessSchema = Type.Composite([AccessEntrySchema, Type.Object({ reason: Type.Union([Type.String(), Type.Null()]) })]);

/**
 * Read stored reasons.
 *
 * @param stored JSON written by the application, or null.
 * @returns The reasons; none when there are none or the text is damaged, which shows as "no reason given".
 * @example parseAccessReasons(null) // []
 */
export function parseAccessReasons(stored: string | null | undefined): AccessReason[] {
  try {
    const parsed: unknown = JSON.parse(stored ?? '[]');
    return Value.Check(Type.Array(AccessReasonSchema), parsed) ? parsed : [];
  } catch { return []; }
}

/**
 * Compare the reasons an AI gave with what the rules found.
 *
 * @param access What the rules found.
 * @param reasons What the AI explained.
 * @returns Entries without a reason, and reasons for something the code does not use.
 * @example matchAccessReasons([], [{ kind: 'website', target: 'a.com', reason: 'x' }]).unused.length // 1
 */
export function matchAccessReasons(access: readonly AccessEntry[], reasons: readonly AccessReason[]): { readonly missing: readonly AccessEntry[]; readonly unused: readonly AccessReason[] } {
  const found = new Set(access.map(accessKey));
  const given = new Set(reasons.filter(({ reason }) => reason.trim() !== '').map(accessKey));
  return { missing: access.filter((entry) => !given.has(accessKey(entry))), unused: reasons.filter((reason) => !found.has(accessKey(reason))) };
}

/**
 * Put each reason beside what it explains, in the order people see it.
 *
 * @param access What the rules found.
 * @param reasons What the AI explained.
 * @returns Every entry, ordered by kind and then by target.
 * @example showAccess([{ kind: 'program', target: 'git', actions: ['starts'], places: [] }], [])[0].reason // null
 */
export function showAccess(access: readonly AccessEntry[], reasons: readonly AccessReason[]): ShownAccess[] {
  const given = new Map(reasons.map((reason) => [accessKey(reason), reason.reason.trim()]));
  return [...access]
    .sort((left, right) => ACCESS_KINDS.indexOf(left.kind) - ACCESS_KINDS.indexOf(right.kind) || (left.target < right.target ? -1 : left.target > right.target ? 1 : 0))
    .map((entry) => ({ ...entry, reason: given.get(accessKey(entry)) || null }));
}
