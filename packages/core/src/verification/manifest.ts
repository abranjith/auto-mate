// ---------------------------------------------------------------------------
// The output manifest (FEAT-107 TASK-001).
//
// `manifest.json` is written by generated code: UNTRUSTED. The parser is
// tolerant and total — it returns null for anything that is not a valid
// declaration and never throws, because a script that wrote nonsense is a
// failed run to explain, not a crashed server. Filenames are validated as
// plain relative names; they are labels to match against files on disk, never
// paths to join.
// ---------------------------------------------------------------------------

import { ARTIFACT_TYPES, type ArtifactType } from '../contracts/generation-api';

/** One declared output, in memory's manifest shape. */
export interface ManifestEntry {
  readonly filename: string;
  readonly type: ArtifactType;
  readonly title: string;
  readonly description: string;
}

/** A parsed, valid manifest. */
export interface OutputManifest {
  readonly artifacts: readonly ManifestEntry[];
}

/** How the declaration and the output directory compare. */
export interface OutputReconciliation {
  readonly declaredCount: number;
  readonly producedCount: number;
  /** Declared filenames with no file on disk. */
  readonly missing: readonly string[];
  /** Files on disk nobody declared (the manifest itself excluded). */
  readonly undeclared: readonly string[];
}

const MAX_FILENAME = 255;

/**
 * Whether a declared filename is a plain relative name: no separator, no `..`, no drive, no control characters.
 *
 * @param name A model-declared filename.
 * @returns True when it can only name a file directly inside the output directory.
 * @example isPlainFilename('totals.csv') // true
 */
export function isPlainFilename(name: string): boolean {
  if (name.length === 0 || name.length > MAX_FILENAME) return false;
  if (name === '.' || name === '..' || name.includes('..')) return false;
  if (/[\\/:]/.test(name)) return false;
  return ![...name].some((char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f);
}

function entryOf(value: unknown): ManifestEntry | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  const { filename, type, title, description } = item;
  if (typeof filename !== 'string' || !isPlainFilename(filename)) return null;
  if (typeof type !== 'string' || !(ARTIFACT_TYPES as readonly string[]).includes(type)) return null;
  return { filename, type: type as ArtifactType, title: typeof title === 'string' ? title : filename, description: typeof description === 'string' ? description : '' };
}

/**
 * Parse a manifest. Never throws.
 *
 * @param text The raw file content.
 * @returns The manifest, or null for invalid JSON, a missing `artifacts` array, or any invalid entry.
 * @example parseOutputManifest('{"artifacts":[{"filename":"a.csv","type":"csv","title":"A","description":""}]}')
 */
export function parseOutputManifest(text: string): OutputManifest | null {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return null; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const artifacts = (parsed as { artifacts?: unknown }).artifacts;
  if (!Array.isArray(artifacts)) return null;
  const entries: ManifestEntry[] = [];
  for (const raw of artifacts) {
    const entry = entryOf(raw);
    if (!entry) return null;
    entries.push(entry);
  }
  return { artifacts: entries };
}

/** Most sentences kept from a script's own account. */
export const MAX_ACCOUNT_NOTES = 10;
/** Longest sentence kept from a script's own account, in characters. */
export const MAX_ACCOUNT_NOTE_CHARS = 300;
/** Control characters, and the marks that reorder text on screen. */
// eslint-disable-next-line no-control-regex -- control characters are exactly what is removed
const UNPRINTABLE = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/g;

/** One line of plain text, cut to the limit without splitting a character. */
function noteText(raw: string): string {
  const text = raw.replace(UNPRINTABLE, ' ').trim();
  if (text.length <= MAX_ACCOUNT_NOTE_CHARS) return text;
  return `${text.slice(0, MAX_ACCOUNT_NOTE_CHARS - 1).replace(/[\ud800-\udbff]$/, '').trimEnd()}…`;
}

/**
 * Read what the script says it did to the data: the manifest's optional `notes`.
 * It is a claim by untrusted code and may quote the person's file, so it is
 * shown on screen only, never logged and never put in a prompt. It cannot
 * affect the run: `parseOutputManifest` ignores the key.
 *
 * @param manifestJson The manifest as the script wrote it, or null when there is none.
 * @returns Up to 10 sentences, an empty list when it says it changed nothing, or null when it said nothing readable.
 * @example parseScriptAccount('{"artifacts":[],"notes":["Left out 3 rows."]}') // ['Left out 3 rows.']
 */
export function parseScriptAccount(manifestJson: string | null): string[] | null {
  if (manifestJson === null) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(manifestJson); } catch { return null; }
  const notes = parsed && typeof parsed === 'object' ? (parsed as { notes?: unknown }).notes : undefined;
  if (!Array.isArray(notes) || !notes.every((note): note is string => typeof note === 'string')) return null;
  return notes.map(noteText).filter((note) => note !== '').slice(0, MAX_ACCOUNT_NOTES);
}

/**
 * Compare declared outputs with the files actually present.
 *
 * @param declared Declared filenames.
 * @param produced Filenames found in the output directory.
 * @returns Counts plus what is missing and what nobody declared; `manifest.json` never counts as produced.
 * @example reconcileOutputs(['a.csv'], ['a.csv', 'manifest.json']).missing // []
 */
export function reconcileOutputs(declared: readonly string[], produced: readonly string[]): OutputReconciliation {
  const files = produced.filter((name) => name !== 'manifest.json');
  const present = new Set(files);
  const named = new Set(declared);
  return { declaredCount: declared.length, producedCount: files.length, missing: declared.filter((name) => !present.has(name)), undeclared: files.filter((name) => !named.has(name)) };
}
