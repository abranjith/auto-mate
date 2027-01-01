import { MAX_GUIDANCE_CHARS } from '../generation/limits';

export const TEMPLATE_NAME_MAX_CHARS = 120;
/** The longest description a person can write for a saved task. */
export const TEMPLATE_DESCRIPTION_MAX_CHARS = 2_000;
export const TEMPLATE_PAGE_DEFAULT = 20;
export const TEMPLATE_PAGE_MAX = 50;
export const MAX_MAPPING_NOTE_CHARS = MAX_GUIDANCE_CHARS;
/** The longest by-hand time a saved task can have: 100 hours. */
export const MANUAL_MINUTES_MAX = 6_000;
