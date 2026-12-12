CREATE TABLE `workspaces` (
	`owner_id` text PRIMARY KEY NOT NULL,
	`version` integer NOT NULL,
	`payload` text NOT NULL,
	`mail` text NOT NULL
);
