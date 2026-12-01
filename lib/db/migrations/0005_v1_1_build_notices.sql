CREATE TABLE `build_notice` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`build_id` text NOT NULL,
	`kind` text NOT NULL,
	`pause_reason` text,
	`created_at` integer NOT NULL,
	`claimed_by` text,
	`claimed_at` integer,
	`shown_at` integer,
	FOREIGN KEY (`build_id`) REFERENCES `build`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "build_notice_kind" CHECK("build_notice"."kind" IN ('paused', 'done', 'not_built')),
	CONSTRAINT "build_notice_pause_reason" CHECK(("build_notice"."kind" = 'paused') = ("build_notice"."pause_reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX `build_notice_pending` ON `build_notice` (`id`) WHERE "build_notice"."shown_at" IS NULL;--> statement-breakpoint
-- Hand-written below: drizzle-kit does not generate triggers.
-- Shell notices (spec FR-014): an in-app build that pauses, changes its pause
-- reason, publishes or ends as *Not built* leaves a notice in the same
-- transaction. A newer notice replaces the build's unshown one.
CREATE TRIGGER `build_notice_on_change`
AFTER UPDATE OF `state`, `pause_reason` ON `build`
WHEN NEW.`origin` = 'app'
  AND (
    (NEW.`state` = 'paused'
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
