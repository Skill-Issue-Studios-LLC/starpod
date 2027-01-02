ALTER TABLE `show` ADD `creation_key` text;--> statement-breakpoint
ALTER TABLE `show` ADD `creation_client` text;--> statement-breakpoint
CREATE UNIQUE INDEX `show_creation_key_unique` ON `show` (`creation_key`);--> statement-breakpoint
CREATE INDEX `show_creation_client_created_at_idx` ON `show` (`creation_client`,`created_at`);