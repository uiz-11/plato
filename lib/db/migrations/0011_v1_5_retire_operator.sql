-- Written by hand (v1.5 plan: Retire the operator build). Courses are built
-- only in the app now, so the command-line builds and the reservation go.
-- Every build of origin `operator` is deleted, so none can hold
-- `build_one_active_per_request` (0009) against an app build. Its stages,
-- steps, activity and notices are deleted first rather than left to the
-- cascade, so the result does not depend on the connection's `foreign_keys`
-- (v1.5 D4). `build.origin` and its CHECK stay: narrowing the CHECK means
-- rebuilding `build` (v1.2 D14).
DELETE FROM `build_activity` WHERE `build_id` IN (SELECT `id` FROM `build` WHERE `origin` = 'operator');--> statement-breakpoint
DELETE FROM `build_step` WHERE `build_id` IN (SELECT `id` FROM `build` WHERE `origin` = 'operator');--> statement-breakpoint
DELETE FROM `build_stage` WHERE `build_id` IN (SELECT `id` FROM `build` WHERE `origin` = 'operator');--> statement-breakpoint
DELETE FROM `build_notice` WHERE `build_id` IN (SELECT `id` FROM `build` WHERE `origin` = 'operator');--> statement-breakpoint
DELETE FROM `build` WHERE `origin` = 'operator';--> statement-breakpoint
-- SQLite refuses to drop a column a trigger names, so the two reservation
-- triggers of 0003 go first.
DROP TRIGGER `build_app_needs_unreserved_request`;--> statement-breakpoint
DROP TRIGGER `course_request_reserve_needs_no_app_build`;--> statement-breakpoint
ALTER TABLE `course_request` DROP COLUMN `operator_reserved_at`;
