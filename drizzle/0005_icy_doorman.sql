CREATE TABLE `mail_backoff` (
	`channel` text PRIMARY KEY NOT NULL,
	`retry_after` integer NOT NULL
);
