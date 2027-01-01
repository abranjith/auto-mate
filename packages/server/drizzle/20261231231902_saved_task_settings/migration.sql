ALTER TABLE `code_version` ADD `declared_settings` text;--> statement-breakpoint
ALTER TABLE `execution` ADD `setting_values` text;--> statement-breakpoint
ALTER TABLE `task_template` ADD `edited_description` text;--> statement-breakpoint
ALTER TABLE `template_revision` ADD `declared_settings` text;--> statement-breakpoint
ALTER TABLE `template_revision` ADD `restored_from_revision_number` integer;