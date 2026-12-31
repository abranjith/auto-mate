CREATE TABLE `result_evidence` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`script_run_id` integer NOT NULL,
	`status` text NOT NULL,
	`reason` text,
	`evidence_json` text NOT NULL,
	`duration_ms` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	CONSTRAINT `fk_result_evidence_script_run_id_script_run_id_fk` FOREIGN KEY (`script_run_id`) REFERENCES `script_run`(`id`) ON DELETE CASCADE,
	CONSTRAINT "result_evidence_status_check" CHECK("status" in ('measured','partial','unavailable')),
	CONSTRAINT "result_evidence_reason_check" CHECK("reason" is null or "reason" in ('time_limit','row_limit','unreadable_file','stopped','internal')),
	CONSTRAINT "result_evidence_measured_check" CHECK(("status" = 'measured') = ("reason" is null)),
	CONSTRAINT "result_evidence_duration_check" CHECK("duration_ms" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `result_evidence_script_run` ON `result_evidence` (`script_run_id`);