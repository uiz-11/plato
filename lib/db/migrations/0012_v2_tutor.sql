CREATE TABLE `entry` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`lesson_id` text NOT NULL,
	`who` text NOT NULL,
	`kind` text NOT NULL,
	`body` text NOT NULL,
	`point_id` text,
	`client_id` text,
	`turn_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`lesson_id`) REFERENCES `lesson`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`turn_id`) REFERENCES `turn`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "entry_who" CHECK("entry"."who" IN ('tutor', 'learner')),
	CONSTRAINT "entry_kind" CHECK("entry"."kind" IN ('text', 'question', 'diagram', 'outline'))
);
--> statement-breakpoint
CREATE INDEX `entry_lesson` ON `entry` (`lesson_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `entry_client` ON `entry` (`lesson_id`,`client_id`);--> statement-breakpoint
CREATE TABLE `lesson` (
	`id` text PRIMARY KEY NOT NULL,
	`subject_id` text NOT NULL,
	`number` integer NOT NULL,
	`title` text,
	`agreed_at` integer,
	`material` text,
	`started_at` integer,
	`closed_at` integer,
	`ended_at` integer,
	`here_ms` integer DEFAULT 0 NOT NULL,
	`last_here_at` integer,
	`failure` text,
	`note_saved_at` integer,
	`note` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`subject_id`) REFERENCES `subject`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "lesson_failure" CHECK("lesson"."failure" IS NULL OR "lesson"."failure" IN ('usage_limit', 'cannot_use', 'could_not_finish'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `lesson_number` ON `lesson` (`subject_id`,`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `lesson_one_unended` ON `lesson` (`subject_id`) WHERE "lesson"."ended_at" IS NULL;--> statement-breakpoint
CREATE TABLE `point` (
	`id` text PRIMARY KEY NOT NULL,
	`subject_id` text NOT NULL,
	`position` integer NOT NULL,
	`text` text NOT NULL,
	`taught_day` text,
	`lesson_day` text,
	`due_day` text,
	`interval_days` integer,
	`ease` real,
	`last_event_day` text,
	`later_day_reviews` integer DEFAULT 0 NOT NULL,
	`last_grade` text,
	FOREIGN KEY (`subject_id`) REFERENCES `subject`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `point_position` ON `point` (`subject_id`,`position`);--> statement-breakpoint
CREATE INDEX `point_due_day` ON `point` (`due_day`);--> statement-breakpoint
CREATE TABLE `source` (
	`id` text PRIMARY KEY NOT NULL,
	`subject_id` text NOT NULL,
	`url` text NOT NULL,
	`title` text NOT NULL,
	`text` text NOT NULL,
	`passages` text,
	`fetched_at` integer NOT NULL,
	FOREIGN KEY (`subject_id`) REFERENCES `subject`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `source_url` ON `source` (`subject_id`,`url`);--> statement-breakpoint
CREATE TABLE `subject` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text,
	`lesson_minutes` integer,
	`left_out` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`last_worked_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `turn` (
	`id` text PRIMARY KEY NOT NULL,
	`lesson_id` text NOT NULL,
	`seq` integer NOT NULL,
	`after_entry_id` integer DEFAULT 0 NOT NULL,
	`state` text DEFAULT 'running' NOT NULL,
	`output` text,
	`taught` text,
	`refused` text,
	`input_tokens` integer,
	`output_tokens` integer,
	`first_piece_ms` integer,
	`failure` text,
	`reason` text,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	FOREIGN KEY (`lesson_id`) REFERENCES `lesson`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "turn_state" CHECK("turn"."state" IN ('running', 'done', 'failed', 'stopped'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `turn_seq` ON `turn` (`lesson_id`,`seq`);--> statement-breakpoint
CREATE UNIQUE INDEX `turn_one_running` ON `turn` (`lesson_id`) WHERE "turn"."state" = 'running';--> statement-breakpoint
CREATE TABLE `tutor_memory` (
	`kind` text PRIMARY KEY NOT NULL,
	`text` text DEFAULT '' NOT NULL,
	`tutor_lines` text DEFAULT '[]' NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "tutor_memory_kind" CHECK("tutor_memory"."kind" IN ('learner', 'notes'))
);
--> statement-breakpoint
-- Added by hand: the two rows of `tutor_memory`, empty, as 0001 seeds `settings`.
INSERT INTO `tutor_memory` (`kind`, `text`, `tutor_lines`, `updated_at`) VALUES ('learner', '', '[]', 0), ('notes', '', '[]', 0);
