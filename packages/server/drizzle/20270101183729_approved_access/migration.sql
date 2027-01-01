CREATE TABLE `template_approval` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`revision_id` integer NOT NULL,
	`content_digest` text NOT NULL,
	`runtime_fingerprint` text NOT NULL,
	`rules_version` integer NOT NULL,
	`access` text NOT NULL,
	`approved_at` integer DEFAULT (unixepoch()) NOT NULL,
	CONSTRAINT `fk_template_approval_revision_id_template_revision_id_fk` FOREIGN KEY (`revision_id`) REFERENCES `template_revision`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `code_version` ADD `access` text;--> statement-breakpoint
ALTER TABLE `code_version` ADD `access_rules_version` integer;--> statement-breakpoint
ALTER TABLE `code_version` ADD `access_reasons` text;--> statement-breakpoint
ALTER TABLE `template_revision` ADD `access_reasons` text;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_execution_approval` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`execution_id` integer NOT NULL,
	`code_version_id` integer NOT NULL,
	`verification_run_id` integer,
	`basis` text DEFAULT 'shown' NOT NULL,
	`content_digest` text NOT NULL,
	`runtime_fingerprint` text NOT NULL,
	`intent_digest` text NOT NULL,
	`decision` text NOT NULL,
	`acknowledged_warnings` integer DEFAULT false NOT NULL,
	`decided_at` integer DEFAULT (unixepoch()) NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	CONSTRAINT `fk_execution_approval_execution_id_execution_id_fk` FOREIGN KEY (`execution_id`) REFERENCES `execution`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_execution_approval_code_version_id_code_version_id_fk` FOREIGN KEY (`code_version_id`) REFERENCES `code_version`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_execution_approval_verification_run_id_verification_run_id_fk` FOREIGN KEY (`verification_run_id`) REFERENCES `verification_run`(`id`) ON DELETE CASCADE,
	CONSTRAINT "execution_approval_decision_check" CHECK("decision" in ('approved','cancelled')),
	CONSTRAINT "execution_approval_basis_check" CHECK("basis" in ('shown','saved_task') and ("basis" = 'saved_task') = ("verification_run_id" is null))
);
--> statement-breakpoint
INSERT INTO `__new_execution_approval`(`id`, `execution_id`, `code_version_id`, `verification_run_id`, `content_digest`, `runtime_fingerprint`, `intent_digest`, `decision`, `acknowledged_warnings`, `decided_at`, `created_at`) SELECT `id`, `execution_id`, `code_version_id`, `verification_run_id`, `content_digest`, `runtime_fingerprint`, `intent_digest`, `decision`, `acknowledged_warnings`, `decided_at`, `created_at` FROM `execution_approval`;--> statement-breakpoint
DROP TABLE `execution_approval`;--> statement-breakpoint
ALTER TABLE `__new_execution_approval` RENAME TO `execution_approval`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `execution_approval_granted` ON `execution_approval` (`execution_id`) WHERE "execution_approval"."decision" = 'approved';--> statement-breakpoint
CREATE INDEX `execution_approval_execution` ON `execution_approval` (`execution_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `template_approval_scope` ON `template_approval` (`revision_id`,`runtime_fingerprint`,`rules_version`);--> statement-breakpoint
-- FEAT-123, hand-added: SQLite's 12-step rebuild ends with a foreign_key_check. Any orphaned row fails this statement, so the whole migration rolls back.
CREATE TEMP TABLE `__fk_guard_approved_access` (`orphans` integer NOT NULL CHECK(`orphans` = 0));--> statement-breakpoint
INSERT INTO `__fk_guard_approved_access` (`orphans`) SELECT count(*) FROM pragma_foreign_key_check;--> statement-breakpoint
DROP TABLE `__fk_guard_approved_access`;
