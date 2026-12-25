CREATE TABLE `picture` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`entry_id` integer NOT NULL,
	`position` integer NOT NULL,
	`type` text NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`small` blob NOT NULL,
	`data` blob NOT NULL,
	FOREIGN KEY (`entry_id`) REFERENCES `entry`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "picture_position" CHECK("picture"."position" BETWEEN 0 AND 3),
	CONSTRAINT "picture_type" CHECK("picture"."type" IN ('image/jpeg', 'image/png'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `picture_place` ON `picture` (`entry_id`,`position`);