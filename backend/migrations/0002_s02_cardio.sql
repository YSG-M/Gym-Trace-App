CREATE TABLE `cardio_offers` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`strength_session_id` text NOT NULL,
	`status` text NOT NULL,
	`target_seconds` integer NOT NULL,
	`cardio_type` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`strength_session_id`) REFERENCES `workout_sessions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cardio_offers_strength_session_id_unique` ON `cardio_offers` (`strength_session_id`);--> statement-breakpoint
CREATE TABLE `cardio_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`strength_session_id` text,
	`type` text NOT NULL,
	`equipment_profile_id` text,
	`equipment_name` text,
	`machine_no` text,
	`is_backfill` integer DEFAULT false NOT NULL,
	`local_date` text NOT NULL,
	`timezone` text NOT NULL,
	`started_at` integer,
	`paused_at` integer,
	`paused_ms` integer DEFAULT 0 NOT NULL,
	`ended_at` integer,
	`target_seconds` integer,
	`active_seconds` integer DEFAULT 0 NOT NULL,
	`distance_m` integer,
	`incline_percent` real,
	`resistance` integer,
	`avg_hr` integer,
	`device_kcal` integer,
	`effort` integer,
	`notes` text,
	`status` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`write_token` text,
	`finish_request_id` text,
	`deleted_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`strength_session_id`) REFERENCES `workout_sessions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`equipment_profile_id`) REFERENCES `equipment_profiles`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "cardio_sessions_ranges" CHECK(active_seconds >= 0 AND paused_ms >= 0 AND (target_seconds IS NULL OR target_seconds > 0) AND (distance_m IS NULL OR distance_m >= 0) AND (incline_percent IS NULL OR (incline_percent >= -10 AND incline_percent <= 40)) AND (resistance IS NULL OR resistance >= 0) AND (avg_hr IS NULL OR (avg_hr >= 30 AND avg_hr <= 250)) AND (device_kcal IS NULL OR device_kcal >= 0) AND (effort IS NULL OR (effort >= 1 AND effort <= 10)))
);
--> statement-breakpoint
CREATE INDEX `cardio_sessions_user_date_idx` ON `cardio_sessions` (`user_id`,`local_date`,`started_at`);--> statement-breakpoint
CREATE INDEX `cardio_sessions_strength_idx` ON `cardio_sessions` (`strength_session_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `cardio_sessions_one_draft_uq` ON `cardio_sessions` (`user_id`) WHERE status = 'draft' AND deleted_at IS NULL;--> statement-breakpoint
ALTER TABLE `user_settings` ADD `cardio_target_sec` integer DEFAULT 1800 NOT NULL;