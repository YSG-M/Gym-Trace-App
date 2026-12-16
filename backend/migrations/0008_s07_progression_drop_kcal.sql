DROP TABLE `daily_activity_overrides`;--> statement-breakpoint
ALTER TABLE `equipment_profiles` ADD `increment_g` integer;--> statement-breakpoint
ALTER TABLE `equipment_profiles` ADD `increment_level` integer;--> statement-breakpoint
ALTER TABLE `user_settings` ADD `show_progression` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `workout_exercises` ADD `effort` text;--> statement-breakpoint
-- S07 default load steps for existing equipment. Twin of defaultIncrement() in backend/src/training/catalog.ts (keep in step).
UPDATE `equipment_profiles` SET
  `increment_level` = CASE WHEN `kind` IN ('machine', 'cable') THEN 1 ELSE NULL END,
  `increment_g` = CASE `kind` WHEN 'machine' THEN 5000 WHEN 'cable' THEN 5000 WHEN 'free_weight' THEN 2000 WHEN 'cardio' THEN NULL ELSE 2500 END;
