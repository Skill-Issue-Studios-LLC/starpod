ALTER TABLE `show` ADD `claim_token` text;--> statement-breakpoint
CREATE UNIQUE INDEX `show_claim_token_unique` ON `show` (`claim_token`);