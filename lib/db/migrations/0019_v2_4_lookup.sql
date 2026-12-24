CREATE TABLE `lookup` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`turn_id` text NOT NULL,
	`step` integer NOT NULL,
	`kind` text NOT NULL,
	`query` text DEFAULT '' NOT NULL,
	`outcome` text,
	`reason` text,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	FOREIGN KEY (`turn_id`) REFERENCES `turn`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "lookup_kind" CHECK("lookup"."kind" IN ('write', 'kept', 'search', 'page', 'keep')),
	CONSTRAINT "lookup_outcome" CHECK("lookup"."outcome" IN ('ok', 'failed', 'refused', 'refused_room'))
);
--> statement-breakpoint
CREATE INDEX `lookup_turn` ON `lookup` (`turn_id`);