CREATE TABLE `creators` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`seed_code` text,
	`name` text NOT NULL,
	`profile_url` text,
	`note` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `creators_seed_uq` ON `creators` (`user_id`,`seed_code`);--> statement-breakpoint
CREATE TABLE `exercise_media` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`exercise_id` text NOT NULL,
	`seed_code` text,
	`provider` text NOT NULL,
	`source_url` text,
	`embed_url` text,
	`asset_path` text,
	`asset_sha256` text,
	`asset_bytes` integer,
	`title` text,
	`author` text,
	`license` text,
	`note` text,
	`verification_status` text NOT NULL,
	`verified_at` integer,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`exercise_id`) REFERENCES `exercises`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "exercise_media_shape" CHECK((provider = 'local' AND asset_path IS NOT NULL AND verification_status = 'authorized_asset') OR (provider <> 'local' AND source_url IS NOT NULL AND asset_path IS NULL AND verification_status <> 'authorized_asset'))
);
--> statement-breakpoint
CREATE INDEX `exercise_media_ex_idx` ON `exercise_media` (`user_id`,`exercise_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `exercise_media_seed_uq` ON `exercise_media` (`user_id`,`seed_code`);--> statement-breakpoint
CREATE TABLE `saved_videos` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`creator_id` text,
	`url` text NOT NULL,
	`title` text,
	`tags` text DEFAULT '[]' NOT NULL,
	`note` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`creator_id`) REFERENCES `creators`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `saved_videos_user_idx` ON `saved_videos` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `video_exercise_links` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`video_id` text NOT NULL,
	`exercise_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`video_id`) REFERENCES `saved_videos`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`exercise_id`) REFERENCES `exercises`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `video_exercise_links_uq` ON `video_exercise_links` (`video_id`,`exercise_id`);--> statement-breakpoint
CREATE INDEX `video_exercise_links_ex_idx` ON `video_exercise_links` (`user_id`,`exercise_id`);