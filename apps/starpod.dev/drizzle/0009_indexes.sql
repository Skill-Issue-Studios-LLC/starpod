CREATE INDEX `deployment_show_id_created_at_idx` ON `deployment` (`show_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `deployment_counted_for_created_at_idx` ON `deployment` (`counted_for`,`created_at`);--> statement-breakpoint
CREATE INDEX `deployment_building_idx` ON `deployment` (`created_at`) WHERE state = 'building';--> statement-breakpoint
CREATE INDEX `show_owner_id_created_at_idx` ON `show` (`owner_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `show_created_by_idx` ON `show` (`created_by`);