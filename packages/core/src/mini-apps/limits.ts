// Mini app limits (FEAT-125). They are constants, not settings. The attempt,
// time, and spend limits of a run that makes an app are the generation ones.

/** Largest app file, in UTF-8 bytes: 256 KiB. */
export const MAX_APP_HTML_BYTES = 262_144;
/** Largest value one app may save, as UTF-8 bytes of JSON: 512 KiB. */
export const MAX_APP_DATA_BYTES = 524_288;
/** Apps that can be pinned to the home page at once. */
export const MAX_PINNED_APPS = 12;
/** Longest app name. */
export const MAX_APP_NAME_CHARS = 80;
/** Longest description the AI may give an app. */
export const MAX_APP_SUMMARY_CHARS = 500;
/** Longest request for a change, the same as a task's request. */
export const MAX_APP_CHANGE_CHARS = 8_000;

/** Saves an app makes within this time become one, and the newest value wins. */
export const APP_SAVE_COMBINE_MS = 500;
/** An app opened properly when nothing goes wrong for this long after it loads. */
export const APP_OPEN_SETTLE_MS = 1_000;
/** An app that has not loaded by now did not open. */
export const APP_OPEN_TIMEOUT_MS = 10_000;
/** How long an app waits for an answer before it gives up on a load or a save. */
export const APP_REPLY_TIMEOUT_MS = 15_000;
/** How long **Close** waits for the last save. */
export const APP_CLOSE_WAIT_MS = 5_000;
/** Loads and saves answered in one second. More are refused. */
export const APP_MAX_REQUESTS_PER_SECOND = 10;
/** Messages accepted in one second. More close the channel. */
export const APP_MAX_MESSAGES_PER_SECOND = 100;
