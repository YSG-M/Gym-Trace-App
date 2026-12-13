CREATE TABLE `exercise_favorites` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`exercise_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`exercise_id`) REFERENCES `exercises`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `exercise_favorites_uq` ON `exercise_favorites` (`user_id`,`exercise_id`);--> statement-breakpoint
ALTER TABLE `exercises` ADD `measure` text DEFAULT 'reps' NOT NULL;--> statement-breakpoint
ALTER TABLE `exercises` ADD `name_en` text;--> statement-breakpoint
ALTER TABLE `exercises` ADD `cues` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `exercises` ADD `mistakes` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `exercises` ADD `substitutes` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `exercises` ADD `rec_sets` integer;--> statement-breakpoint
ALTER TABLE `exercises` ADD `rec_min` integer;--> statement-breakpoint
ALTER TABLE `exercises` ADD `rec_max` integer;--> statement-breakpoint
ALTER TABLE `exercises` ADD `rec_rest_sec` integer;--> statement-breakpoint
ALTER TABLE `exercises` ADD `created_at` integer;--> statement-breakpoint
ALTER TABLE `plan_days` ADD `cardio_target_sec` integer;--> statement-breakpoint
ALTER TABLE `plan_days` ADD `cardio_type` text;--> statement-breakpoint
ALTER TABLE `workout_exercises` ADD `measure` text DEFAULT 'reps' NOT NULL;--> statement-breakpoint
ALTER TABLE `workout_sessions` ADD `cardio_target_sec` integer;--> statement-breakpoint
ALTER TABLE `workout_sessions` ADD `cardio_type` text;--> statement-breakpoint
ALTER TABLE `workout_sets` ADD `duration_sec` integer;--> statement-breakpoint
-- S05: the cardio rule moves from "day_key is push/pull" to an explicit per-day value snapshotted at workout start.
-- Existing push/pull days and workouts keep exactly the S02 behaviour (the user's cardio setting, default 30 min).
UPDATE `plan_days` SET `cardio_target_sec` = COALESCE((SELECT `cardio_target_sec` FROM `user_settings` WHERE `user_settings`.`user_id` = `plan_days`.`user_id`), 1800), `cardio_type` = 'treadmill_run' WHERE `day_key` IN ('push', 'pull');--> statement-breakpoint
UPDATE `workout_sessions` SET `cardio_target_sec` = COALESCE((SELECT `cardio_target_sec` FROM `user_settings` WHERE `user_settings`.`user_id` = `workout_sessions`.`user_id`), 1800), `cardio_type` = 'treadmill_run' WHERE `day_key` IN ('push', 'pull');
