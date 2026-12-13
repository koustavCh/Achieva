CREATE TABLE `profile_sessions` (
	`owner_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`role` text NOT NULL,
	`student_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	PRIMARY KEY(`owner_id`, `token_hash`)
);
