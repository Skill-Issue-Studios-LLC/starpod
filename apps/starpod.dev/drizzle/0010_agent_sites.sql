ALTER TABLE `show` ADD `agent_key` text;--> statement-breakpoint
ALTER TABLE `show` ADD `agent_client` text;--> statement-breakpoint
CREATE UNIQUE INDEX `show_agent_key_unique` ON `show` (`agent_key`);--> statement-breakpoint
CREATE INDEX `show_agent_client_created_at_idx` ON `show` (`agent_client`,`created_at`);