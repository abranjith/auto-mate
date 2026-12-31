/**
 * A run's 1-based position among its task's runs, oldest first: the number people see ("Run 2").
 * Correlated on the outer alias `e` for `execution`. Runs are removed only with their task, so the number never shifts.
 */
export const RUN_NUMBER_SQL = '(select count(*) from execution earlier where earlier.task_id = e.task_id and earlier.id <= e.id)';
