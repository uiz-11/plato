-- Written by hand (v1.4 D1): drizzle-kit rebuilds `build` to widen the
-- `build_pause_reason` CHECK, and inside the migrator's transaction that drops
-- every build's stages, steps, activity and notices with it (v1.2 D14). The
-- column and the trigger are changed here; the CHECK itself, which only gains
-- `learner`, is edited in place by `widenPauseReasonCheck` in `lib/db/migrate.ts`
-- right after the migrator, because the new schema version cannot be written
-- in SQL.
ALTER TABLE `build` ADD `pause_requested_at` integer;--> statement-breakpoint
-- A learner's own pause leaves no shell notice (v1.4 FR-005): the learner just
-- asked for it.
DROP TRIGGER `build_notice_on_change`;--> statement-breakpoint
CREATE TRIGGER `build_notice_on_change`
AFTER UPDATE OF `state`, `pause_reason` ON `build`
WHEN NEW.`origin` = 'app'
  AND (
    (NEW.`state` = 'paused' AND NEW.`pause_reason` <> 'learner'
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
