CREATE TABLE `account_exports` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`object_key` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_exports_token_hash_unique` ON `account_exports` (`token_hash`);--> statement-breakpoint
CREATE INDEX `account_exports_user_idx` ON `account_exports` (`user_id`);--> statement-breakpoint
CREATE INDEX `account_exports_expiry_idx` ON `account_exports` (`expires_at`);--> statement-breakpoint
CREATE TABLE `account_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`type` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`created_at` integer NOT NULL,
	`completed_at` integer,
	`error` text,
	CONSTRAINT "account_jobs_type_check" CHECK("account_jobs"."type" in ('export','delete')),
	CONSTRAINT "account_jobs_status_check" CHECK("account_jobs"."status" in ('queued','processing','completed','failed','cancelled'))
);
--> statement-breakpoint
CREATE INDEX `account_jobs_user_created_idx` ON `account_jobs` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `account_jobs_status_created_idx` ON `account_jobs` (`status`,`created_at`);--> statement-breakpoint
CREATE TABLE `account_settings` (
	`user_id` text PRIMARY KEY NOT NULL,
	`pause_chat_allowed` integer DEFAULT true NOT NULL,
	`notify_new_matches` integer DEFAULT true NOT NULL,
	`notify_new_messages` integer DEFAULT true NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "account_settings_pause_chat_check" CHECK("account_settings"."pause_chat_allowed" in (0,1)),
	CONSTRAINT "account_settings_matches_check" CHECK("account_settings"."notify_new_matches" in (0,1)),
	CONSTRAINT "account_settings_messages_check" CHECK("account_settings"."notify_new_messages" in (0,1))
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_admin_actions` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_id` text,
	`action` text NOT NULL,
	`target_user_id` text,
	`report_id` text,
	`photo_id` text,
	`details` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`target_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`report_id`) REFERENCES `reports`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`photo_id`) REFERENCES `photos`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_admin_actions`("id", "actor_id", "action", "target_user_id", "report_id", "photo_id", "details", "created_at") SELECT "id", "actor_id", "action", "target_user_id", "report_id", "photo_id", "details", "created_at" FROM `admin_actions`;--> statement-breakpoint
DROP TABLE `admin_actions`;--> statement-breakpoint
ALTER TABLE `__new_admin_actions` RENAME TO `admin_actions`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `admin_actions_actor_created_idx` ON `admin_actions` (`actor_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `admin_actions_target_created_idx` ON `admin_actions` (`target_user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `admin_actions_report_idx` ON `admin_actions` (`report_id`);--> statement-breakpoint
CREATE INDEX `admin_actions_photo_idx` ON `admin_actions` (`photo_id`);--> statement-breakpoint
ALTER TABLE `users` ADD `discovery_paused_at` integer;