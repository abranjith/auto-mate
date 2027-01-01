CREATE TABLE `mini_app` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`name` text NOT NULL,
	`pinned_at` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	CONSTRAINT "mini_app_name_check" CHECK(length(trim("name")) between 1 and 80)
);
--> statement-breakpoint
CREATE TABLE `mini_app_candidate` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`execution_id` integer NOT NULL,
	`attempt` integer NOT NULL,
	`status` text NOT NULL,
	`name` text NOT NULL,
	`summary` text NOT NULL,
	`html` text NOT NULL,
	`sha256` text NOT NULL,
	`byte_size` integer NOT NULL,
	`problems` text NOT NULL,
	`base_version_number` integer,
	`open_check` text DEFAULT 'pending' NOT NULL,
	`open_problem` text,
	`checked_at` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	CONSTRAINT `fk_mini_app_candidate_execution_id_execution_id_fk` FOREIGN KEY (`execution_id`) REFERENCES `execution`(`id`) ON DELETE CASCADE,
	CONSTRAINT "mini_app_candidate_status_check" CHECK("status" in ('refused','passed')),
	CONSTRAINT "mini_app_candidate_attempt_check" CHECK("attempt" >= 1),
	CONSTRAINT "mini_app_candidate_open_check" CHECK("open_check" in ('pending','passed','failed')),
	CONSTRAINT "mini_app_candidate_open_status_check" CHECK("status" = 'passed' or "open_check" = 'pending'),
	CONSTRAINT "mini_app_candidate_checked_check" CHECK(("open_check" = 'pending') = ("checked_at" is null))
);
--> statement-breakpoint
CREATE TABLE `mini_app_data` (
	`app_id` integer PRIMARY KEY,
	`value` text,
	`byte_size` integer NOT NULL,
	`revision` integer NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	CONSTRAINT `fk_mini_app_data_app_id_mini_app_id_fk` FOREIGN KEY (`app_id`) REFERENCES `mini_app`(`id`) ON DELETE CASCADE,
	CONSTRAINT "mini_app_data_size_check" CHECK("byte_size" >= 0),
	CONSTRAINT "mini_app_data_revision_check" CHECK("revision" >= 1)
);
--> statement-breakpoint
CREATE TABLE `mini_app_task` (
	`task_id` integer PRIMARY KEY,
	`app_id` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	CONSTRAINT `fk_mini_app_task_task_id_task_id_fk` FOREIGN KEY (`task_id`) REFERENCES `task`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_mini_app_task_app_id_mini_app_id_fk` FOREIGN KEY (`app_id`) REFERENCES `mini_app`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `mini_app_version` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`app_id` integer NOT NULL,
	`version_number` integer NOT NULL,
	`html` text NOT NULL,
	`sha256` text NOT NULL,
	`byte_size` integer NOT NULL,
	`summary` text NOT NULL,
	`source_execution_id` integer,
	`restored_from_version_number` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	CONSTRAINT `fk_mini_app_version_app_id_mini_app_id_fk` FOREIGN KEY (`app_id`) REFERENCES `mini_app`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_mini_app_version_source_execution_id_execution_id_fk` FOREIGN KEY (`source_execution_id`) REFERENCES `execution`(`id`) ON DELETE SET NULL,
	CONSTRAINT "mini_app_version_number_check" CHECK("version_number" >= 1),
	CONSTRAINT "mini_app_version_digest_check" CHECK(length("sha256") = 64),
	CONSTRAINT "mini_app_version_size_check" CHECK("byte_size" >= 0)
);
--> statement-breakpoint
CREATE INDEX `mini_app_pinned` ON `mini_app` (`pinned_at`) WHERE "mini_app"."pinned_at" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX `mini_app_candidate_attempt` ON `mini_app_candidate` (`execution_id`,`attempt`);--> statement-breakpoint
CREATE UNIQUE INDEX `mini_app_candidate_passed` ON `mini_app_candidate` (`execution_id`) WHERE "mini_app_candidate"."status" = 'passed';--> statement-breakpoint
CREATE INDEX `mini_app_task_app` ON `mini_app_task` (`app_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `mini_app_version_number` ON `mini_app_version` (`app_id`,`version_number`);--> statement-breakpoint
CREATE UNIQUE INDEX `mini_app_version_source` ON `mini_app_version` (`source_execution_id`) WHERE "mini_app_version"."source_execution_id" is not null;