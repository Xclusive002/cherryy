CREATE TABLE `travel_locations` (
	`user_id` text PRIMARY KEY NOT NULL,
	`city_id` text NOT NULL,
	`country_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`city_id`) REFERENCES `cities`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`country_id`) REFERENCES `countries`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `travel_locations_city_idx` ON `travel_locations` (`city_id`);--> statement-breakpoint
CREATE INDEX `travel_locations_country_idx` ON `travel_locations` (`country_id`);--> statement-breakpoint
CREATE INDEX `travel_locations_expires_idx` ON `travel_locations` (`expires_at`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_cities` (
	`id` text PRIMARY KEY NOT NULL,
	`state_id` text,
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
INSERT INTO `__new_cities`("id", "state_id", "country_id", "name", "lat", "lng", "timezone", "population") SELECT "id", "state_id", "country_id", "name", "lat", "lng", "timezone", "population" FROM `cities`;--> statement-breakpoint
DROP TABLE `cities`;--> statement-breakpoint
ALTER TABLE `__new_cities` RENAME TO `cities`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `cities_country_name_idx` ON `cities` (`country_id`,`name`);--> statement-breakpoint
CREATE INDEX `cities_state_name_idx` ON `cities` (`state_id`,`name`);--> statement-breakpoint
CREATE INDEX `cities_lat_lng_idx` ON `cities` (`lat`,`lng`);