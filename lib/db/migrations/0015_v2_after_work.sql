ALTER TABLE `lesson` ADD `memory_copy` text;--> statement-breakpoint
ALTER TABLE `lesson` ADD `after_runs` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `lesson` ADD `after_running_at` integer;--> statement-breakpoint
ALTER TABLE `lesson` ADD `after_failure` text;