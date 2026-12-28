CREATE TABLE `lesson_note` (
	`id` text PRIMARY KEY NOT NULL,
	`subject_id` text NOT NULL,
	`review` integer NOT NULL,
	`subject_name` text,
	`first_at` integer NOT NULL,
	`last_at` integer NOT NULL,
	`unanswered` integer NOT NULL,
	`written_at` integer,
	FOREIGN KEY (`subject_id`) REFERENCES `subject`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `review` (
	`id` text PRIMARY KEY NOT NULL,
	`lesson_id` text NOT NULL,
	`first_entry_id` integer NOT NULL,
	`began_at` integer NOT NULL,
	`last_entry_id` integer,
	`ended_at` integer,
	FOREIGN KEY (`lesson_id`) REFERENCES `lesson`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_one_running` ON `review` (`lesson_id`) WHERE "review"."ended_at" IS NULL;--> statement-breakpoint
ALTER TABLE `lesson` ADD `noted_entry_id` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
INSERT INTO `subject` (`id`, `created_at`, `last_worked_at`)
	VALUES ('reviews', unixepoch() * 1000, unixepoch() * 1000);--> statement-breakpoint
INSERT INTO `lesson` (`id`, `subject_id`, `number`, `session_id`, `created_at`)
	VALUES ('reviews', 'reviews', 1, '00000000-0000-4000-8000-000000000000', unixepoch() * 1000);--> statement-breakpoint
UPDATE `lesson` SET `noted_entry_id` =
	coalesce((SELECT max(`id`) FROM `entry` WHERE `entry`.`lesson_id` = `lesson`.`id`), 0);
