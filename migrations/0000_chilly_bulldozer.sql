CREATE TABLE `blocks` (
	`blocker_id` text NOT NULL,
	`blocked_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`blocker_id`, `blocked_id`),
	FOREIGN KEY (`blocker_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`blocked_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "blocks_not_self_check" CHECK("blocks"."blocker_id" != "blocks"."blocked_id")
);
--> statement-breakpoint
CREATE INDEX `blocks_blocked_idx` ON `blocks` (`blocked_id`);--> statement-breakpoint
CREATE TABLE `cities` (
	`id` text PRIMARY KEY NOT NULL,
	`state_id` text NOT NULL,
	`country_id` text NOT NULL,
	`name` text NOT NULL,
	`lat` real,
	`lng` real,
	`timezone` text,
	`population` integer,
	FOREIGN KEY (`state_id`) REFERENCES `states`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`country_id`) REFERENCES `countries`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `cities_country_name_idx` ON `cities` (`country_id`,`name`);--> statement-breakpoint
CREATE INDEX `cities_state_name_idx` ON `cities` (`state_id`,`name`);--> statement-breakpoint
CREATE INDEX `cities_lat_lng_idx` ON `cities` (`lat`,`lng`);--> statement-breakpoint
CREATE TABLE `countries` (
	`id` text PRIMARY KEY NOT NULL,
	`iso2` text NOT NULL,
	`name` text NOT NULL,
	`phone_code` text,
	`default_distance_unit` text DEFAULT 'km' NOT NULL,
	`currency` text,
	CONSTRAINT "countries_distance_unit_check" CHECK("countries"."default_distance_unit" in ('km','mi'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `countries_iso2_unique` ON `countries` (`iso2`);--> statement-breakpoint
CREATE TABLE `feed_queue` (
	`user_id` text NOT NULL,
	`candidate_id` text NOT NULL,
	`score` real NOT NULL,
	`reasons` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `candidate_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`candidate_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `feed_queue_user_score_idx` ON `feed_queue` (`user_id`,`score`);--> statement-breakpoint
CREATE INDEX `feed_queue_candidate_idx` ON `feed_queue` (`candidate_id`);--> statement-breakpoint
CREATE TABLE `matches` (
	`id` text PRIMARY KEY NOT NULL,
	`user_a` text NOT NULL,
	`user_b` text NOT NULL,
	`created_at` integer NOT NULL,
	`unmatched_at` integer,
	FOREIGN KEY (`user_a`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_b`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "matches_order_check" CHECK("matches"."user_a" < "matches"."user_b")
);
--> statement-breakpoint
CREATE INDEX `matches_user_b_idx` ON `matches` (`user_b`);--> statement-breakpoint
CREATE UNIQUE INDEX `matches_user_pair_unique` ON `matches` (`user_a`,`user_b`);--> statement-breakpoint
CREATE TABLE `messages` (
	`id` text PRIMARY KEY NOT NULL,
	`match_id` text NOT NULL,
	`sender_id` text NOT NULL,
	`body` text NOT NULL,
	`created_at` integer NOT NULL,
	`read_at` integer,
	FOREIGN KEY (`match_id`) REFERENCES `matches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`sender_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `messages_match_created_idx` ON `messages` (`match_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `messages_match_read_idx` ON `messages` (`match_id`,`read_at`);--> statement-breakpoint
CREATE INDEX `messages_sender_idx` ON `messages` (`sender_id`);--> statement-breakpoint
CREATE TABLE `photos` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`r2_key` text NOT NULL,
	`position` integer NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`moderation_status` text DEFAULT 'pending' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "photos_moderation_check" CHECK("photos"."moderation_status" in ('pending','approved','rejected'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `photos_user_position_unique` ON `photos` (`user_id`,`position`);--> statement-breakpoint
CREATE INDEX `photos_user_moderation_idx` ON `photos` (`user_id`,`moderation_status`);--> statement-breakpoint
CREATE TABLE `preferences` (
	`user_id` text PRIMARY KEY NOT NULL,
	`seeking_genders` text DEFAULT '[]' NOT NULL,
	`age_min` integer DEFAULT 18 NOT NULL,
	`age_max` integer DEFAULT 99 NOT NULL,
	`max_distance_km` integer DEFAULT 50 NOT NULL,
	`same_country_only` integer DEFAULT false NOT NULL,
	`intent` text DEFAULT 'flexible' NOT NULL,
	`intent_note` text,
	`availability_mask` integer DEFAULT 0 NOT NULL,
	`can_host` integer,
	`vibe_tags` text DEFAULT '[]' NOT NULL,
	`dealbreakers` text DEFAULT '[]' NOT NULL,
	`visibility` text DEFAULT 'everyone' NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "preferences_intent_check" CHECK("preferences"."intent" in ('tonight','this_week','flexible','ongoing_casual')),
	CONSTRAINT "preferences_visibility_check" CHECK("preferences"."visibility" in ('everyone','liked_only','hidden')),
	CONSTRAINT "preferences_age_check" CHECK("preferences"."age_min" >= 18 and "preferences"."age_max" >= "preferences"."age_min"),
	CONSTRAINT "preferences_mask_check" CHECK("preferences"."availability_mask" >= 0 and "preferences"."availability_mask" <= 268435455)
);
--> statement-breakpoint
CREATE INDEX `preferences_visibility_intent_idx` ON `preferences` (`visibility`,`intent`);--> statement-breakpoint
CREATE TABLE `profiles` (
	`user_id` text PRIMARY KEY NOT NULL,
	`display_name` text NOT NULL,
	`dob` text NOT NULL,
	`gender` text NOT NULL,
	`bio` text,
	`language_codes` text DEFAULT '[]' NOT NULL,
	`verified_photo_at` integer,
	`country_code` text NOT NULL,
	`state_id` text,
	`city_id` text,
	`lat_coarse` real,
	`lng_coarse` real,
	`geohash6` text,
	`timezone` text,
	`distance_unit` text DEFAULT 'km' NOT NULL,
	`onboarding_step` integer DEFAULT 0 NOT NULL,
	`onboarding_done_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`state_id`) REFERENCES `states`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`city_id`) REFERENCES `cities`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "profiles_distance_unit_check" CHECK("profiles"."distance_unit" in ('km','mi'))
);
--> statement-breakpoint
CREATE INDEX `profiles_country_state_city_idx` ON `profiles` (`country_code`,`state_id`,`city_id`);--> statement-breakpoint
CREATE INDEX `profiles_geohash6_idx` ON `profiles` (`geohash6`);--> statement-breakpoint
CREATE INDEX `profiles_lat_lng_idx` ON `profiles` (`lat_coarse`,`lng_coarse`);--> statement-breakpoint
CREATE INDEX `profiles_state_id_idx` ON `profiles` (`state_id`);--> statement-breakpoint
CREATE INDEX `profiles_city_id_idx` ON `profiles` (`city_id`);--> statement-breakpoint
CREATE TABLE `reports` (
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
	CONSTRAINT "reports_reason_check" CHECK("reports"."reason" in ('spam','harassment','fake','inappropriate','underage','other')),
	CONSTRAINT "reports_status_check" CHECK("reports"."status" in ('open','actioned','dismissed'))
);
--> statement-breakpoint
CREATE INDEX `reports_status_created_idx` ON `reports` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `reports_target_idx` ON `reports` (`target_id`);--> statement-breakpoint
CREATE INDEX `reports_reporter_idx` ON `reports` (`reporter_id`);--> statement-breakpoint
CREATE INDEX `reports_match_idx` ON `reports` (`match_id`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id_hash` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`user_agent_hash` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sessions_user_id_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `sessions_user_expires_idx` ON `sessions` (`user_id`,`expires_at`);--> statement-breakpoint
CREATE TABLE `states` (
	`id` text PRIMARY KEY NOT NULL,
	`country_id` text NOT NULL,
	`name` text NOT NULL,
	`code` text,
	`lat` real,
	`lng` real,
	FOREIGN KEY (`country_id`) REFERENCES `countries`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `states_country_name_idx` ON `states` (`country_id`,`name`);--> statement-breakpoint
CREATE TABLE `swipes` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_id` text NOT NULL,
	`target_id` text NOT NULL,
	`action` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`target_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "swipes_action_check" CHECK("swipes"."action" in ('like','pass','super'))
);
--> statement-breakpoint
CREATE INDEX `swipes_actor_created_idx` ON `swipes` (`actor_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `swipes_target_created_idx` ON `swipes` (`target_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `swipes_actor_target_unique` ON `swipes` (`actor_id`,`target_id`);--> statement-breakpoint
CREATE TABLE `user_signals` (
	`user_id` text PRIMARY KEY NOT NULL,
	`pref_vector` text DEFAULT '[]' NOT NULL,
	`impressions_today` integer DEFAULT 0 NOT NULL,
	`impressions_day` text NOT NULL,
	`likes_sent_today` integer DEFAULT 0 NOT NULL,
	`response_rate` real DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`google_sub` text NOT NULL,
	`email` text NOT NULL,
	`email_verified` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`last_active_at` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`is_admin` integer DEFAULT false NOT NULL,
	CONSTRAINT "users_status_check" CHECK("users"."status" in ('pending','active','paused','banned','deleted'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_google_sub_unique` ON `users` (`google_sub`);--> statement-breakpoint
CREATE INDEX `users_status_last_active_idx` ON `users` (`status`,`last_active_at`);