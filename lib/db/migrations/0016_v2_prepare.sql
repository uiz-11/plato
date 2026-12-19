ALTER TABLE `lesson` ADD `prepared_at` integer;--> statement-breakpoint
ALTER TABLE `lesson` ADD `prepare_runs` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `lesson` ADD `prepare_running_at` integer;--> statement-breakpoint
ALTER TABLE `lesson` ADD `prepare_failure` text;--> statement-breakpoint
ALTER TABLE `lesson` ADD `prepare_pages` text;--> statement-breakpoint
ALTER TABLE `lesson` ADD `prepare_tokens` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `lesson` ADD `material_given` integer DEFAULT false NOT NULL;