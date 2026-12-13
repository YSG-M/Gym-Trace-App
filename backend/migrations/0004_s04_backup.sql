CREATE TABLE `data_state` (
	`user_id` text PRIMARY KEY NOT NULL,
	`epoch` integer DEFAULT 1 NOT NULL,
	`lock_until` integer,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `restore_point_chunks` (
	`point_id` text NOT NULL,
	`seq` integer NOT NULL,
	`data` text NOT NULL,
	FOREIGN KEY (`point_id`) REFERENCES `restore_points`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `restore_point_chunks_uq` ON `restore_point_chunks` (`point_id`,`seq`);--> statement-breakpoint
CREATE TABLE `restore_points` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`schema_version` integer NOT NULL,
	`size_bytes` integer NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `restore_points_user_idx` ON `restore_points` (`user_id`,`created_at`);--> statement-breakpoint
-- Existing users start at restore epoch 1 (new users get their row from ensureUser).
INSERT OR IGNORE INTO `data_state` (`user_id`, `epoch`, `updated_at`) SELECT `id`, 1, 0 FROM `users`;
