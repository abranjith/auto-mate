PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_generation_attempt` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`execution_id` integer NOT NULL,
	`code_version_id` integer,
	`attempt` integer NOT NULL,
	`call_id` text,
	`status` text DEFAULT 'running' NOT NULL,
	`refusal_reason` text,
	`tests_total` integer,
	`tests_passed` integer,
	`tests_failed` integer,
	`exit_code` integer,
	`manifest_present` integer,
	`diagnostic_digest` text,
	`dropped_line_count` integer,
	`duration_ms` integer,
	`started_at` integer DEFAULT (unixepoch()) NOT NULL,
	`settled_at` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	CONSTRAINT `fk_generation_attempt_execution_id_execution_id_fk` FOREIGN KEY (`execution_id`) REFERENCES `execution`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_generation_attempt_code_version_id_code_version_id_fk` FOREIGN KEY (`code_version_id`) REFERENCES `code_version`(`id`) ON DELETE CASCADE,
	CONSTRAINT "generation_attempt_status_check" CHECK("status" in ('running','passed','failed','errored','timed_out','aborted','refused','blocked')),
	CONSTRAINT "generation_attempt_refusal_check" CHECK("refusal_reason" is null or "refusal_reason" in ('attempt_limit','time_limit','cost_limit','diagnostics_not_granted','runtime_unavailable')),
	CONSTRAINT "generation_attempt_refused_check" CHECK(("status" = 'refused') = ("refusal_reason" is not null)),
	CONSTRAINT "generation_attempt_attempt_check" CHECK("attempt" >= 1)
);
--> statement-breakpoint
INSERT INTO `__new_generation_attempt`(`id`, `execution_id`, `code_version_id`, `attempt`, `call_id`, `status`, `refusal_reason`, `tests_total`, `tests_passed`, `tests_failed`, `exit_code`, `manifest_present`, `diagnostic_digest`, `dropped_line_count`, `duration_ms`, `started_at`, `settled_at`, `created_at`) SELECT `id`, `execution_id`, `code_version_id`, `attempt`, `call_id`, `status`, `refusal_reason`, `tests_total`, `tests_passed`, `tests_failed`, `exit_code`, `manifest_present`, `diagnostic_digest`, `dropped_line_count`, `duration_ms`, `started_at`, `settled_at`, `created_at` FROM `generation_attempt`;--> statement-breakpoint
DROP TABLE `generation_attempt`;--> statement-breakpoint
ALTER TABLE `__new_generation_attempt` RENAME TO `generation_attempt`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_verification_check` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`verification_run_id` integer NOT NULL,
	`check_key` text NOT NULL,
	`status` text NOT NULL,
	`is_blocking` integer NOT NULL,
	`summary` text NOT NULL,
	`detail` text,
	`duration_ms` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	CONSTRAINT `fk_verification_check_verification_run_id_verification_run_id_fk` FOREIGN KEY (`verification_run_id`) REFERENCES `verification_run`(`id`) ON DELETE CASCADE,
	CONSTRAINT "verification_check_key_check" CHECK("check_key" in ('integrity','safeguard','contract_entrypoint','contract_inputs','contract_outputs','lint','security','tests')),
	CONSTRAINT "verification_check_status_check" CHECK("status" in ('passed','failed','skipped','errored'))
);
--> statement-breakpoint
INSERT INTO `__new_verification_check`(`id`, `verification_run_id`, `check_key`, `status`, `is_blocking`, `summary`, `detail`, `duration_ms`, `created_at`) SELECT `id`, `verification_run_id`, `check_key`, `status`, `is_blocking`, `summary`, `detail`, `duration_ms`, `created_at` FROM `verification_check`;--> statement-breakpoint
DROP TABLE `verification_check`;--> statement-breakpoint
ALTER TABLE `__new_verification_check` RENAME TO `verification_check`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `generation_attempt_number` ON `generation_attempt` (`execution_id`,`attempt`);--> statement-breakpoint
CREATE UNIQUE INDEX `generation_attempt_version` ON `generation_attempt` (`code_version_id`) WHERE "generation_attempt"."code_version_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX `generation_attempt_call` ON `generation_attempt` (`call_id`) WHERE "generation_attempt"."call_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX `verification_check_key` ON `verification_check` (`verification_run_id`,`check_key`);--> statement-breakpoint
-- FEAT-118, hand-added: SQLite's 12-step rebuild ends with a foreign_key_check. Any orphaned row fails this statement, so the whole migration rolls back.
CREATE TEMP TABLE `__fk_guard_safeguards` (`orphans` integer NOT NULL CHECK(`orphans` = 0));--> statement-breakpoint
INSERT INTO `__fk_guard_safeguards` (`orphans`) SELECT count(*) FROM pragma_foreign_key_check;--> statement-breakpoint
DROP TABLE `__fk_guard_safeguards`;
