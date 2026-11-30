DROP INDEX `chatgpt_registration_identity`;--> statement-breakpoint
ALTER TABLE `chatgpt_registration` DROP COLUMN `workspace_id`;--> statement-breakpoint
ALTER TABLE `chatgpt_registration` DROP COLUMN `workspace_name`;