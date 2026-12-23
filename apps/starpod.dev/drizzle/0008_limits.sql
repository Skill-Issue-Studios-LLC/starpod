ALTER TABLE `deployment` ADD `counted_for` text;--> statement-breakpoint
ALTER TABLE `show` ADD `created_by` text;--> statement-breakpoint
UPDATE `show` SET `created_by` = `owner_id`;
