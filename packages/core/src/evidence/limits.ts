/** `AUTOMATE_MAX_EVIDENCE_ROWS`: rows counted across all of a run's output tables before counts become a minimum. */
export const MAX_EVIDENCE_ROWS = 1_000_000;
/** `AUTOMATE_EVIDENCE_TIMEOUT_MS`: wall-clock limit on measuring one run's outputs. */
export const EVIDENCE_TIMEOUT_MS = 30_000;
/** Column names kept for one table's added or missing columns. The count is always the full one. */
export const MAX_EVIDENCE_COLUMN_NAMES = 50;
