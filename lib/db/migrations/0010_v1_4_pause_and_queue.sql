-- Written by hand (v1.4 D1): drizzle-kit rebuilds `build` to widen the
-- `build_pause_reason` CHECK, and inside the migrator's transaction that drops
-- every build's stages, steps, activity and notices with it (v1.2 D14). The
-- columns, the index, the backfill and the trigger are changed here; the CHECK
-- itself, which only gains `learner` and `all`, is edited in place by
-- `widenPauseReasonCheck` in `lib/db/migrate.ts` right after the migrator,
-- because the new schema version cannot be written in SQL.
ALTER TABLE `build` ADD `pause_requested_at` integer;--> statement-breakpoint
ALTER TABLE `build` ADD `queue_order` integer;--> statement-breakpoint
-- The queue keeps today's order (v1.4 D3): every build that can still run is
-- numbered by `seq`. A build that ended keeps null, because a trigger refuses
-- to change an ended row and nothing reads its order.
UPDATE `build` SET `queue_order` = `seq` WHERE `state` IN ('queued', 'building', 'paused');--> statement-breakpoint
CREATE UNIQUE INDEX `build_queue_order` ON `build` (`queue_order`) WHERE "build"."queue_order" IS NOT NULL;--> statement-breakpoint
ALTER TABLE `settings` ADD `builds_paused_at` integer;--> statement-breakpoint
-- A pause the learner asked for, one build or all, leaves no shell notice
-- (v1.4 FR-005, FR-010): the learner just did it.
DROP TRIGGER `build_notice_on_change`;--> statement-breakpoint
CREATE TRIGGER `build_notice_on_change`
AFTER UPDATE OF `state`, `pause_reason` ON `build`
WHEN NEW.`origin` = 'app'
  AND (
    (NEW.`state` = 'paused' AND NEW.`pause_reason` NOT IN ('learner', 'all')
      AND (OLD.`state` <> 'paused' OR OLD.`pause_reason` IS NOT NEW.`pause_reason`))
    OR (NEW.`state` IN ('done', 'not_built') AND OLD.`state` <> NEW.`state`)
  )
BEGIN
  UPDATE `build_notice` SET `shown_at` = NEW.`updated_at`
    WHERE `build_id` = NEW.`id` AND `shown_at` IS NULL;
  INSERT INTO `build_notice` (`build_id`, `kind`, `pause_reason`, `created_at`)
    VALUES (
      NEW.`id`,
      NEW.`state`,
      CASE WHEN NEW.`state` = 'paused' THEN NEW.`pause_reason` END,
      NEW.`updated_at`
    );
END;
