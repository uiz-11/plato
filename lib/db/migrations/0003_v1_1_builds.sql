CREATE TABLE `build` (
	`id` text PRIMARY KEY NOT NULL,
	`seq` integer NOT NULL,
	`request_id` text NOT NULL,
	`origin` text NOT NULL,
	`registration_id` text,
	`state` text DEFAULT 'queued' NOT NULL,
	`stage` text DEFAULT 'key_questions' NOT NULL,
	`pause_reason` text,
	`not_built_reason` text,
	`start_over_of` text,
	`course_id` text,
	`progress` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`started_at` integer,
	`progress_at` integer,
	`finished_at` integer,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`request_id`) REFERENCES `course_request`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`registration_id`) REFERENCES `chatgpt_registration`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "build_origin" CHECK("build"."origin" IN ('app', 'operator')),
	CONSTRAINT "build_state" CHECK("build"."state" IN ('queued', 'building', 'paused', 'done', 'not_built', 'cancelled')),
	CONSTRAINT "build_stage" CHECK("build"."stage" IN ('key_questions', 'scope', 'research', 'write', 'check', 'publish')),
	CONSTRAINT "build_pause_reason" CHECK(("build"."state" = 'paused') = ("build"."pause_reason" IS NOT NULL) AND ("build"."pause_reason" IS NULL OR "build"."pause_reason" IN ('usage_limit', 'access_lost', 'not_eligible', 'different_account', 'interrupted'))),
	CONSTRAINT "build_not_built_reason" CHECK(("build"."state" = 'not_built') = ("build"."not_built_reason" IS NOT NULL)),
	CONSTRAINT "build_course" CHECK("build"."state" <> 'done' OR "build"."course_id" IS NOT NULL),
	CONSTRAINT "build_finished" CHECK(("build"."state" IN ('done', 'not_built', 'cancelled')) = ("build"."finished_at" IS NOT NULL)),
	CONSTRAINT "build_progress" CHECK("build"."progress" BETWEEN 0 AND 1000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `build_seq` ON `build` (`seq`);--> statement-breakpoint
CREATE UNIQUE INDEX `build_one_active_per_request` ON `build` (`request_id`) WHERE "build"."state" IN ('queued', 'building', 'paused');--> statement-breakpoint
CREATE UNIQUE INDEX `build_one_running_in_app` ON `build` ((1)) WHERE "build"."state" = 'building' AND "build"."origin" = 'app';--> statement-breakpoint
CREATE INDEX `build_request` ON `build` (`request_id`);--> statement-breakpoint
CREATE TABLE `build_activity` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`build_id` text NOT NULL,
	`at` integer NOT NULL,
	`stage` text,
	`step_seq` integer,
	`kind` text NOT NULL,
	`message` text NOT NULL,
	FOREIGN KEY (`build_id`) REFERENCES `build`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "build_activity_kind" CHECK("build_activity"."kind" IN ('step', 'problem', 'retry', 'fix', 'status'))
);
--> statement-breakpoint
CREATE INDEX `build_activity_build` ON `build_activity` (`build_id`,`id`);--> statement-breakpoint
CREATE TABLE `build_stage` (
	`build_id` text NOT NULL,
	`stage` text NOT NULL,
	`status` text DEFAULT 'waiting' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`result` text,
	`started_at` integer,
	`ended_at` integer,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`build_id`, `stage`),
	FOREIGN KEY (`build_id`) REFERENCES `build`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "build_stage_stage" CHECK("build_stage"."stage" IN ('key_questions', 'scope', 'research', 'write', 'check', 'publish')),
	CONSTRAINT "build_stage_status" CHECK("build_stage"."status" IN ('waiting', 'running', 'fixing', 'paused', 'passed', 'failed')),
	CONSTRAINT "build_stage_attempts" CHECK("build_stage"."attempts" BETWEEN 0 AND 3)
);
--> statement-breakpoint
CREATE TABLE `build_step` (
	`build_id` text NOT NULL,
	`seq` integer NOT NULL,
	`stage` text NOT NULL,
	`attempt` integer NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`tries` integer DEFAULT 1 NOT NULL,
	`state` text,
	`result` text,
	`started_at` integer NOT NULL,
	`committed_at` integer,
	PRIMARY KEY(`build_id`, `seq`),
	FOREIGN KEY (`build_id`) REFERENCES `build`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "build_step_stage" CHECK("build_step"."stage" IN ('key_questions', 'scope', 'research', 'write', 'check', 'publish')),
	CONSTRAINT "build_step_kind" CHECK("build_step"."kind" IN ('model', 'tool')),
	CONSTRAINT "build_step_status" CHECK("build_step"."status" IN ('running', 'committed')),
	CONSTRAINT "build_step_committed" CHECK(("build_step"."status" = 'committed') = ("build_step"."committed_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE `chatgpt_connection` (
	`id` integer PRIMARY KEY NOT NULL,
	`host_id` text,
	`active_registration_id` text,
	`offer_seen_at` integer,
	`plan_usage_first_enabled_at` integer,
	`plan_notice_dismissed_at` integer,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`active_registration_id`) REFERENCES `chatgpt_registration`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "chatgpt_connection_one_row" CHECK("chatgpt_connection"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE `chatgpt_registration` (
	`id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`subject` text NOT NULL,
	`workspace_id` text DEFAULT '' NOT NULL,
	`email` text,
	`name` text,
	`workspace_name` text,
	`state` text DEFAULT 'ready' NOT NULL,
	`plan_usage` integer DEFAULT false NOT NULL,
	`usage_limited_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "chatgpt_registration_state" CHECK("chatgpt_registration"."state" IN ('ready', 'needs_reconnecting', 'not_eligible'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `chatgpt_registration_client` ON `chatgpt_registration` (`client_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `chatgpt_registration_identity` ON `chatgpt_registration` (`subject`,`workspace_id`);--> statement-breakpoint
ALTER TABLE `course_request` ADD `operator_reserved_at` integer;--> statement-breakpoint
-- Hand-written below: drizzle-kit does not generate seeds or triggers.
-- The one connection row, *Not connected*.
INSERT OR IGNORE INTO `chatgpt_connection` (`id`, `updated_at`) VALUES (1, 0);--> statement-breakpoint
-- Request ownership (spec FR-022, SC-005): an app build cannot start on a
-- request the operator reserved, and the operator cannot reserve a request
-- with an active app build. Writes are serialized, so of two concurrent claims
-- exactly one succeeds.
CREATE TRIGGER `build_app_needs_unreserved_request`
BEFORE INSERT ON `build`
WHEN NEW.`origin` = 'app' AND NEW.`state` IN ('queued', 'building', 'paused')
  AND (SELECT `operator_reserved_at` FROM `course_request` WHERE `id` = NEW.`request_id`) IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'request_reserved_by_operator');
END;--> statement-breakpoint
CREATE TRIGGER `course_request_reserve_needs_no_app_build`
BEFORE UPDATE OF `operator_reserved_at` ON `course_request`
WHEN OLD.`operator_reserved_at` IS NULL AND NEW.`operator_reserved_at` IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM `build`
    WHERE `request_id` = NEW.`id` AND `origin` = 'app'
      AND `state` IN ('queued', 'building', 'paused')
  )
BEGIN
  SELECT RAISE(ABORT, 'request_has_app_build');
END;--> statement-breakpoint
-- A build never becomes active again once it ends (FR-010: cancelled builds
-- never publish), so ownership is checked only when a build is created.
CREATE TRIGGER `build_ended_stays_ended`
BEFORE UPDATE OF `state` ON `build`
WHEN OLD.`state` IN ('done', 'not_built', 'cancelled') AND NEW.`state` <> OLD.`state`
BEGIN
  SELECT RAISE(ABORT, 'build_already_ended');
END;--> statement-breakpoint
-- Displayed progress never goes backward within a build (FR-014).
CREATE TRIGGER `build_progress_never_decreases`
BEFORE UPDATE OF `progress` ON `build`
WHEN NEW.`progress` < OLD.`progress`
BEGIN
  SELECT RAISE(ABORT, 'build_progress_decreased');
END;
