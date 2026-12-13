CREATE TABLE `workspace_parts` (
	`owner_id` text NOT NULL,
	`part` integer NOT NULL,
	`content` text NOT NULL,
	PRIMARY KEY(`owner_id`, `part`)
);
