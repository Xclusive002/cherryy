CREATE TABLE `admin_actions` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_id` text NOT NULL,
	`action` text NOT NULL,
	`target_user_id` text,
	`report_id` text,
	`photo_id` text,
	`details` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`target_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`report_id`) REFERENCES `reports`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`photo_id`) REFERENCES `photos`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `admin_actions_actor_created_idx` ON `admin_actions` (`actor_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `admin_actions_target_created_idx` ON `admin_actions` (`target_user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `admin_actions_report_idx` ON `admin_actions` (`report_id`);--> statement-breakpoint
CREATE INDEX `admin_actions_photo_idx` ON `admin_actions` (`photo_id`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_reports` (
	`id` text PRIMARY KEY NOT NULL,
	`reporter_id` text NOT NULL,
	`target_id` text NOT NULL,
	`match_id` text,
	`reason` text NOT NULL,
	`details` text,
	`status` text DEFAULT 'open' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`reporter_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`target_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`match_id`) REFERENCES `matches`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "reports_reason_check" CHECK("__new_reports"."reason" in ('underage','harassment','fake_profile','scam','explicit_content','other')),
	CONSTRAINT "reports_status_check" CHECK("__new_reports"."status" in ('open','actioned','dismissed'))
);
--> statement-breakpoint
INSERT INTO `__new_reports`("id", "reporter_id", "target_id", "match_id", "reason", "details", "status", "created_at") SELECT "id", "reporter_id", "target_id", "match_id", CASE "reason" WHEN 'spam' THEN 'scam' WHEN 'fake' THEN 'fake_profile' WHEN 'inappropriate' THEN 'explicit_content' ELSE "reason" END, "details", "status", "created_at" FROM `reports`;--> statement-breakpoint
DROP TABLE `reports`;--> statement-breakpoint
ALTER TABLE `__new_reports` RENAME TO `reports`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `reports_status_created_idx` ON `reports` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `reports_target_idx` ON `reports` (`target_id`);--> statement-breakpoint
CREATE INDEX `reports_reporter_idx` ON `reports` (`reporter_id`);--> statement-breakpoint
CREATE INDEX `reports_match_idx` ON `reports` (`match_id`);--> statement-breakpoint
ALTER TABLE `users` ADD `safety_hold_at` integer;