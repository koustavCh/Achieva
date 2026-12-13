CREATE TABLE `inbox_connections` (
	`owner_id` text NOT NULL,
	`mailbox` text NOT NULL,
	`nonce` text NOT NULL,
	`ciphertext` text NOT NULL,
	PRIMARY KEY(`owner_id`, `mailbox`)
);
--> statement-breakpoint
CREATE TABLE `inbox_reads` (
	`owner_id` text NOT NULL,
	`mailbox` text NOT NULL,
	`message_id` text NOT NULL,
	`opened_at` integer NOT NULL,
	PRIMARY KEY(`owner_id`, `mailbox`, `message_id`)
);
--> statement-breakpoint
CREATE TABLE `inbox_replies` (
	`owner_id` text NOT NULL,
	`mailbox` text NOT NULL,
	`request_id` text NOT NULL,
	`message_id` text NOT NULL,
	`recipient` text NOT NULL,
	`body` text NOT NULL,
	`created_at` integer NOT NULL,
	`sent_at` integer,
	`receipt` text,
	PRIMARY KEY(`owner_id`, `mailbox`, `request_id`)
);
--> statement-breakpoint
CREATE INDEX `inbox_thread` ON `inbox_replies` (`owner_id`,`mailbox`,`message_id`,`sent_at`);