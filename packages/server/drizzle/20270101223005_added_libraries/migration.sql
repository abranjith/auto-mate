CREATE TABLE `allowed_library` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`name` text NOT NULL,
	`origin` text,
	`allowed_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `library_set` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`digest` text NOT NULL,
	`requested` text NOT NULL,
	`pyproject` text NOT NULL,
	`lock_text` text NOT NULL,
	`checks` text NOT NULL,
	`warnings` text,
	`warnings_checked_at` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
ALTER TABLE `code_version` ADD `library_set_id` integer REFERENCES library_set(id) ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE `runtime_environment` ADD `library_set_id` integer REFERENCES library_set(id) ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE `template_revision` ADD `library_set_id` integer REFERENCES library_set(id) ON DELETE RESTRICT;--> statement-breakpoint
CREATE UNIQUE INDEX `allowed_library_name` ON `allowed_library` (`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `library_set_digest` ON `library_set` (`digest`);