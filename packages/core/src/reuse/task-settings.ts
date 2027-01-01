// ---------------------------------------------------------------------------
// Settings of a saved task (FEAT-121).
//
// A script declares the few values a person may want to change next time. The
// browser and the server check values with the same functions here, and the
// server's answer decides. A message names the setting and what is allowed; it
// never repeats the value, because a value may be the person's own data.
// ---------------------------------------------------------------------------

import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { ValidationError } from '../errors/index';
import { RevisionIntegrityError } from '../errors/reuse-errors';

export const MAX_DECLARED_SETTINGS = 8;
export const MAX_SETTING_OPTIONS = 20;
export const MAX_SETTING_MAGNITUDE = 1e12;
export const SETTINGS_ENV_NAME = 'AUTOMATE_SETTINGS';
export const SETTING_KINDS = ['number', 'choice', 'yes_no'] as const;

const Closed = { additionalProperties: false } as const;
const Common = {
  name: Type.String({ pattern: '^[a-z][a-z0-9_]{0,39}$' }),
  label: Type.String({ minLength: 1, maxLength: 80, pattern: '\\S' }),
  help: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
};
const Amount = Type.Number({ minimum: -MAX_SETTING_MAGNITUDE, maximum: MAX_SETTING_MAGNITUDE });
const OptionText = Type.String({ minLength: 1, maxLength: 60, pattern: '\\S' });

/** A setting as stored: one closed shape for each kind. */
export const DeclaredSettingSchema = Type.Union([
  Type.Object({ ...Common, kind: Type.Literal('number'), default: Amount, min: Amount, max: Amount, integer: Type.Boolean(), unit: Type.Optional(Type.String({ minLength: 1, maxLength: 20 })) }, Closed),
  Type.Object({ ...Common, kind: Type.Literal('choice'), default: OptionText, options: Type.Array(Type.Object({ value: OptionText, label: OptionText }, Closed), { minItems: 2, maxItems: MAX_SETTING_OPTIONS }) }, Closed),
  Type.Object({ ...Common, kind: Type.Literal('yes_no'), default: Type.Boolean() }, Closed),
]);
export const SettingValueSchema = Type.Union([Type.Number(), Type.String({ maxLength: 60 }), Type.Boolean()]);
export const SettingValuesSchema = Type.Record(Type.String(), SettingValueSchema);
/** A setting as a person sees it on the approval screen and in the run record. All text is untrusted. */
export const RunSettingSchema = Type.Object({ label: Type.String(), value: Type.String(), usual: Type.String(), changed: Type.Boolean() }, Closed);

/** The same settings as one flat shape, which is easier for a model to fill in. {@link validateDeclaredSettings} makes them strict. */
export const SettingArgsSchema = Type.Object({
  name: Type.String({ description: 'The key in AUTOMATE_SETTINGS: lowercase letters, digits, and underscores, such as `months`.' }),
  label: Type.String({ description: 'What the person sees, such as "Older than". Plain English, at most 80 characters.' }),
  help: Type.Optional(Type.String({ description: 'One short sentence of explanation, only when the label needs it.' })),
  kind: Type.Union(SETTING_KINDS.map((kind) => Type.Literal(kind))),
  default: Type.Union([Type.Number(), Type.String(), Type.Boolean()], { description: 'The value the person asked for this time.' }),
  min: Type.Optional(Type.Number({ description: 'number only, required: the smallest value that makes sense.' })),
  max: Type.Optional(Type.Number({ description: 'number only, required: the largest value that makes sense.' })),
  integer: Type.Optional(Type.Boolean({ description: 'number only: true for whole numbers.' })),
  unit: Type.Optional(Type.String({ description: 'number only: such as "months".' })),
  options: Type.Optional(Type.Array(Type.Object({ value: Type.String(), label: Type.String() }, Closed), { description: 'choice only, required: 2 to 20 options.' })),
}, Closed);

export type SettingArgs = Static<typeof SettingArgsSchema>;
export type DeclaredSetting = Static<typeof DeclaredSettingSchema>;
export type SettingValue = Static<typeof SettingValueSchema>;
export type SettingValues = Readonly<Record<string, SettingValue>>;
export type RunSetting = Static<typeof RunSettingSchema>;

const oneLine = (text: string | undefined): string | undefined => text?.trim().replace(/\s+/g, ' ') || undefined;
const optional = <K extends string>(key: K, text: string | undefined): { [P in K]?: string } => (text === undefined ? {} : { [key]: text } as { [P in K]?: string });
const amount = (value: number): string => value.toLocaleString('en-US', { maximumFractionDigits: 20 });

/** Keep only the fields the kind has. Missing ones stay undefined, so the strict check names the setting. */
function strictForm(raw: SettingArgs): unknown {
  const common = { name: raw.name, label: oneLine(raw.label) ?? '', ...optional('help', oneLine(raw.help)), kind: raw.kind, default: raw.default };
  switch (raw.kind) {
    case 'number': return { ...common, min: raw.min, max: raw.max, integer: raw.integer ?? false, ...optional('unit', oneLine(raw.unit)) };
    case 'choice': return { ...common, options: raw.options?.map(({ value, label }) => ({ value, label: oneLine(label) ?? '' })) };
    case 'yes_no': return common;
    default: return raw.kind satisfies never;
  }
}

/** What must be true of a setting beyond its shape, or null. */
function declarationProblem(setting: DeclaredSetting): string | null {
  if (setting.kind === 'number' && setting.min >= setting.max) return 'its min must be below its max';
  if (setting.kind === 'number' && setting.integer && ![setting.min, setting.max].every(Number.isInteger)) return 'its min and max must be whole numbers, because integer is true';
  if (setting.kind === 'choice' && new Set(setting.options.map(({ value }) => value)).size !== setting.options.length) return 'two of its options have the same value';
  return settingProblem(setting, setting.default) ? 'its default is not a value it allows' : null;
}

const SHAPES: Readonly<Record<DeclaredSetting['kind'], string>> = {
  number: 'a name of lowercase letters, digits, and underscores, a label of 1 to 80 characters, a numeric default, min and max between -1e12 and 1e12, and an optional unit of at most 20 characters',
  choice: 'a name of lowercase letters, digits, and underscores, a label of 1 to 80 characters, 2 to 20 options whose value and label have 1 to 60 characters, and one of those values as the default',
  yes_no: 'a name of lowercase letters, digits, and underscores, a label of 1 to 80 characters, and true or false as the default',
};

/**
 * Check a list of settings and put it in its stored form.
 * @param raw The settings as the AI declared them, or as stored.
 * @returns The strict settings, in the given order.
 * @throws ValidationError saying which setting is wrong, by position, and what it needs.
 * @example validateDeclaredSettings([{ name: 'months', label: 'Older than', kind: 'number', default: 6, min: 1, max: 60, integer: true, unit: 'months' }])
 */
export function validateDeclaredSettings(raw: readonly SettingArgs[]): DeclaredSetting[] {
  if (raw.length > MAX_DECLARED_SETTINGS) throw new ValidationError(`Declare at most ${MAX_DECLARED_SETTINGS} settings. Keep the ones a person is most likely to change.`);
  const settings = raw.map((entry, index) => {
    const strict = strictForm(entry);
    if (!Value.Check(DeclaredSettingSchema, strict)) throw new ValidationError(`Setting ${index + 1} is not valid. A ${entry.kind} setting needs ${SHAPES[entry.kind]}. help has at most 200 characters.`);
    const problem = declarationProblem(strict);
    if (problem) throw new ValidationError(`Setting ${index + 1} is not valid: ${problem}.`);
    return strict;
  });
  if (new Set(settings.map(({ name }) => name)).size !== settings.length) throw new ValidationError('Two settings have the same name. Give each its own.');
  return settings;
}

/**
 * Read stored settings.
 * @param stored A JSON list, or null for code without settings.
 * @returns The settings; an empty list when there are none.
 * @throws RevisionIntegrityError when the stored text is not a valid list.
 * @example parseDeclaredSettings(null) // []
 */
export function parseDeclaredSettings(stored: string | null): DeclaredSetting[] {
  if (stored === null) return [];
  try {
    const value: unknown = JSON.parse(stored);
    if (!Value.Check(Type.Array(SettingArgsSchema), value)) throw new RevisionIntegrityError();
    return validateDeclaredSettings(value);
  } catch { throw new RevisionIntegrityError(); }
}

/**
 * What a setting allows, in a few words.
 * @param setting One declared setting.
 * @returns A range, the options, or "Yes or No".
 * @example describeSettingRange(months) // '1 to 60'
 */
export function describeSettingRange(setting: DeclaredSetting): string {
  switch (setting.kind) {
    case 'number': return `${amount(setting.min)} to ${amount(setting.max)}`;
    case 'choice': return setting.options.map(({ label }) => label).join(', ');
    case 'yes_no': return 'Yes or No';
    default: return setting satisfies never;
  }
}

/**
 * Say what is wrong with a value, without repeating it.
 * @param setting The setting it is for.
 * @param value Any value.
 * @returns One sentence naming the setting and what it allows, or null when the value is fine.
 * @example settingProblem(months, 99) // 'Older than must be a whole number from 1 to 60.'
 */
export function settingProblem(setting: DeclaredSetting, value: unknown): string | null {
  switch (setting.kind) {
    case 'number': {
      const fits = typeof value === 'number' && Number.isFinite(value) && value >= setting.min && value <= setting.max && (!setting.integer || Number.isInteger(value));
      return fits ? null : `${setting.label} must be a ${setting.integer ? 'whole number' : 'number'} from ${describeSettingRange(setting)}.`;
    }
    case 'choice': return setting.options.some((option) => option.value === value) ? null : `${setting.label} must be one of: ${describeSettingRange(setting)}.`;
    case 'yes_no': return typeof value === 'boolean' ? null : `${setting.label} must be yes or no.`;
    default: return setting satisfies never;
  }
}

/**
 * Work out every value a run uses.
 * @param declared The settings of the code that runs.
 * @param given What the person chose. A setting left out uses its default.
 * @returns One value for each declared setting.
 * @throws ValidationError for a value that is not allowed, or a setting the code does not have.
 * @example resolveSettingValues([months], { months: 12 }) // { months: 12 }
 */
export function resolveSettingValues(declared: readonly DeclaredSetting[], given: Readonly<Record<string, unknown>> = {}): SettingValues {
  const names = new Set(declared.map(({ name }) => name));
  if (Object.keys(given).some((name) => !names.has(name))) throw new ValidationError(declared.length ? 'This saved task does not have one of the settings you sent. Reload it and choose again.' : 'This saved task has no settings to change.');
  return Object.fromEntries(declared.map((setting) => {
    const value = Object.hasOwn(given, setting.name) ? given[setting.name] : setting.default;
    const problem = settingProblem(setting, value);
    if (problem) throw new ValidationError(problem);
    return [setting.name, value as SettingValue];
  }));
}

/**
 * The settings and values of one run, from what is stored. A generated run stores no values: it uses the defaults.
 * @param declaration The code version's stored settings.
 * @param values The execution's stored values, or null.
 * @returns The settings, and one value for each.
 * @throws RevisionIntegrityError when either stored text is not valid.
 * @example effectiveSettings(version.declaredSettings, execution.settingValues).values
 */
export function effectiveSettings(declaration: string | null, values: string | null): { readonly declared: DeclaredSetting[]; readonly values: SettingValues } {
  const declared = parseDeclaredSettings(declaration);
  try {
    const stored: unknown = values === null ? {} : JSON.parse(values);
    if (!Value.Check(SettingValuesSchema, stored)) throw new RevisionIntegrityError();
    return { declared, values: resolveSettingValues(declared, stored) };
  } catch { throw new RevisionIntegrityError(); }
}

/**
 * A value as a person reads it.
 * @param setting The setting it is for.
 * @param value An allowed value.
 * @returns The number with its unit, the option's label, or Yes or No.
 * @example formatSettingValue(months, 6) // '6 months'
 */
export function formatSettingValue(setting: DeclaredSetting, value: SettingValue): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return `${amount(value)}${setting.kind === 'number' && setting.unit ? ` ${setting.unit}` : ''}`;
  return setting.kind === 'choice' ? setting.options.find((option) => option.value === value)?.label ?? value : value;
}

/**
 * Settings for the approval screen and the run record.
 * @param declared The settings of the code that runs.
 * @param values One value for each.
 * @returns Each label with the value used, the usual value, and whether they differ.
 * @example describeRunSettings([months], { months: 12 }) // [{ label: 'Older than', value: '12 months', usual: '6 months', changed: true }]
 */
export function describeRunSettings(declared: readonly DeclaredSetting[], values: SettingValues): RunSetting[] {
  return declared.map((setting) => {
    const value = values[setting.name] ?? setting.default;
    return { label: setting.label, value: formatSettingValue(setting, value), usual: formatSettingValue(setting, setting.default), changed: value !== setting.default };
  });
}

/**
 * Environment entries that carry the settings to Python.
 * @param values One value for each declared setting; empty for code without settings.
 * @returns Nothing without settings, otherwise one JSON object in plain ASCII, which every platform passes on unchanged.
 * @example settingsEnvironment({ months: 12 }) // { AUTOMATE_SETTINGS: '{"months":12}' }
 */
export function settingsEnvironment(values: SettingValues): Record<string, string> {
  if (!Object.keys(values).length) return {};
  return { [SETTINGS_ENV_NAME]: JSON.stringify(values).replace(/[\u007f-\uffff]/g, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`) };
}
