CREATE TABLE `body_weights` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`local_date` text NOT NULL,
	`recorded_at` integer NOT NULL,
	`weight_g` integer NOT NULL,
	`note` text,
	`deleted_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "body_weights_range" CHECK(weight_g >= 20000 AND weight_g <= 300000)
);
--> statement-breakpoint
CREATE INDEX `body_weights_user_date_idx` ON `body_weights` (`user_id`,`local_date`,`recorded_at`);--> statement-breakpoint
CREATE TABLE `daily_activity_overrides` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`local_date` text NOT NULL,
	`kcal` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "daily_activity_overrides_range" CHECK(kcal >= 0 AND kcal <= 10000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `daily_activity_overrides_uq` ON `daily_activity_overrides` (`user_id`,`local_date`);--> statement-breakpoint
ALTER TABLE `user_settings` ADD `height_cm` integer;--> statement-breakpoint
ALTER TABLE `user_settings` ADD `show_body_metrics` integer DEFAULT true NOT NULL;