-- Written by hand (v1.2 D14): drizzle-kit rebuilds `build` to add a CHECK,
-- and inside the migrator's transaction that drops every build's stages,
-- steps, activity and notices with it.
ALTER TABLE `build` ADD `target_kind` text DEFAULT 'course' NOT NULL CONSTRAINT "build_target_kind" CHECK(`target_kind` IN ('course', 'outline', 'lesson', 'checkpoint'));--> statement-breakpoint
ALTER TABLE `build` ADD `target_id` text CONSTRAINT "build_target_id" CHECK((`target_kind` IN ('lesson', 'checkpoint')) = (`target_id` IS NOT NULL));--> statement-breakpoint
DROP INDEX `build_one_active_per_request`;--> statement-breakpoint
CREATE UNIQUE INDEX `build_one_active_per_request` ON `build` (`request_id`) WHERE "build"."state" IN ('queued', 'building', 'paused') AND "build"."target_kind" IN ('course', 'outline');--> statement-breakpoint
CREATE UNIQUE INDEX `build_one_active_per_part` ON `build` (`request_id`,`target_kind`,`target_id`) WHERE "build"."state" IN ('queued', 'building', 'paused') AND "build"."target_kind" IN ('lesson', 'checkpoint');--> statement-breakpoint
-- An app build that has never started and has no lesson work becomes an
-- outline build; its carried results stay (D18).
UPDATE `build` SET `target_kind` = 'outline'
WHERE `origin` = 'app' AND `started_at` IS NULL AND `state` IN ('queued', 'paused')
  AND `stage` IN ('key_questions', 'scope', 'research');
