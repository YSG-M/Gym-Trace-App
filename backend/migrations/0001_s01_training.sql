CREATE TABLE `equipment_profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`available` integer NOT NULL,
	`scale` text DEFAULT 'none' NOT NULL,
	`machine_no` text,
	`seat_setting` text,
	`handle` text,
	`notes` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `equipment_user_code_uq` ON `equipment_profiles` (`user_id`,`code`);--> statement-breakpoint
CREATE TABLE `exercises` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`aliases` text DEFAULT '[]' NOT NULL,
	`primary_muscles` text DEFAULT '[]' NOT NULL,
	`secondary_muscles` text DEFAULT '[]' NOT NULL,
	`equipment_code` text,
	`requires_code` text,
	`weight_mode` text NOT NULL,
	`default_load_multiplier` integer DEFAULT 1 NOT NULL,
	`archived_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `exercises_code_unique` ON `exercises` (`code`);--> statement-breakpoint
CREATE TABLE `plan_day_exercises` (
	`id` text PRIMARY KEY NOT NULL,
	`plan_day_id` text NOT NULL,
	`user_id` text NOT NULL,
	`slot_code` text NOT NULL,
	`exercise_id` text NOT NULL,
	`position` integer NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`target_sets` integer NOT NULL,
	`rep_min` integer NOT NULL,
	`rep_max` integer NOT NULL,
	`rest_sec` integer NOT NULL,
	`load_multiplier` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`plan_day_id`) REFERENCES `plan_days`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`exercise_id`) REFERENCES `exercises`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `plan_day_exercises_day_idx` ON `plan_day_exercises` (`plan_day_id`,`position`);--> statement-breakpoint
CREATE TABLE `plan_days` (
	`id` text PRIMARY KEY NOT NULL,
	`plan_id` text NOT NULL,
	`user_id` text NOT NULL,
	`day_key` text NOT NULL,
	`name` text NOT NULL,
	`position` integer NOT NULL,
	FOREIGN KEY (`plan_id`) REFERENCES `plans`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `plan_days_plan_pos_uq` ON `plan_days` (`plan_id`,`position`);--> statement-breakpoint
CREATE TABLE `plans` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`template_code` text NOT NULL,
	`name` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`next_day_position` integer DEFAULT 0 NOT NULL,
	`last_advanced_session_id` text,
	`is_active` integer DEFAULT true NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `plans_user_template_uq` ON `plans` (`user_id`,`template_code`);--> statement-breakpoint
CREATE TABLE `workout_exercises` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`user_id` text NOT NULL,
	`exercise_id` text NOT NULL,
	`name` text NOT NULL,
	`primary_muscles` text NOT NULL,
	`target_sets` integer,
	`rep_min` integer,
	`rep_max` integer,
	`rest_sec` integer,
	`equipment_snapshot` text NOT NULL,
	`weight_mode` text NOT NULL,
	`scale` text NOT NULL,
	`comparison_key` text NOT NULL,
	`position` integer NOT NULL,
	`skipped` integer DEFAULT false NOT NULL,
	`notes` text,
	FOREIGN KEY (`session_id`) REFERENCES `workout_sessions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`exercise_id`) REFERENCES `exercises`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `workout_exercises_session_idx` ON `workout_exercises` (`session_id`,`position`);--> statement-breakpoint
CREATE INDEX `workout_exercises_cmp_idx` ON `workout_exercises` (`user_id`,`comparison_key`);--> statement-breakpoint
CREATE TABLE `workout_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text DEFAULT 'strength' NOT NULL,
	`plan_id` text,
	`plan_day_id` text,
	`plan_name` text,
	`plan_version` integer,
	`day_key` text,
	`day_name` text,
	`is_planned_day` integer DEFAULT false NOT NULL,
	`is_backfill` integer DEFAULT false NOT NULL,
	`local_date` text NOT NULL,
	`timezone` text NOT NULL,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	`status` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`write_token` text,
	`notes` text,
	`advanced_plan` integer DEFAULT false NOT NULL,
	`finish_request_id` text,
	`deleted_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`plan_id`) REFERENCES `plans`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`plan_day_id`) REFERENCES `plan_days`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `workout_sessions_user_date_idx` ON `workout_sessions` (`user_id`,`local_date`,`started_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `workout_sessions_one_draft_uq` ON `workout_sessions` (`user_id`) WHERE status = 'draft' AND deleted_at IS NULL;--> statement-breakpoint
CREATE TABLE `workout_sets` (
	`id` text PRIMARY KEY NOT NULL,
	`workout_exercise_id` text NOT NULL,
	`session_id` text NOT NULL,
	`user_id` text NOT NULL,
	`set_index` integer NOT NULL,
	`group_id` text NOT NULL,
	`set_type` text NOT NULL,
	`weight_g` integer,
	`level` integer,
	`assist_g` integer,
	`reps` integer,
	`side` text DEFAULT 'none' NOT NULL,
	`load_multiplier` integer DEFAULT 1 NOT NULL,
	`rir` integer,
	`status` text NOT NULL,
	`completed_at` integer,
	`notes` text,
	`pain_flag` integer DEFAULT false NOT NULL,
	`form_flag` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`workout_exercise_id`) REFERENCES `workout_exercises`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`session_id`) REFERENCES `workout_sessions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "workout_sets_nonneg" CHECK((weight_g IS NULL OR weight_g >= 0) AND (level IS NULL OR level >= 0) AND (assist_g IS NULL OR assist_g >= 0) AND (reps IS NULL OR reps >= 0) AND (rir IS NULL OR (rir >= 0 AND rir <= 10)) AND load_multiplier IN (1, 2))
);
--> statement-breakpoint
CREATE INDEX `workout_sets_exercise_idx` ON `workout_sets` (`workout_exercise_id`,`set_index`);--> statement-breakpoint
CREATE INDEX `workout_sets_session_idx` ON `workout_sets` (`session_id`);