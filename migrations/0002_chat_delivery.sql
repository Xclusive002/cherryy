CREATE TABLE `onboarding_drafts` (
	`user_id` text PRIMARY KEY NOT NULL,
	`current_step` text DEFAULT 'dob' NOT NULL,
	`draft_json` text DEFAULT '{}' NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `onboarding_drafts_step_idx` ON `onboarding_drafts` (`current_step`,`updated_at`);--> statement-breakpoint
ALTER TABLE `messages` ADD `client_id` text;--> statement-breakpoint
ALTER TABLE `messages` ADD `delivered_at` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `messages_sender_client_unique` ON `messages` (`match_id`,`sender_id`,`client_id`);