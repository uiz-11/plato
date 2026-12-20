ALTER TABLE `settings` ADD `language` text DEFAULT 'en' NOT NULL CONSTRAINT "settings_language" CHECK("language" IN ('en', 'zh'));
