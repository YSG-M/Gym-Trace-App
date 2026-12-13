ALTER TABLE `user_settings` ADD `focus_series` text;--> statement-breakpoint
CREATE INDEX `workout_exercises_user_exercise_idx` ON `workout_exercises` (`user_id`,`exercise_id`);