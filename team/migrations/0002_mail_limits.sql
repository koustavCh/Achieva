-- These are test deployment tables only. Keep V31's production schema intact.
CREATE TABLE IF NOT EXISTS team_mail_limits (
  owner_id TEXT PRIMARY KEY NOT NULL,
  hour_start INTEGER NOT NULL,
  attempts INTEGER NOT NULL
);
-- Provider cursors may refer to unrelated messages. Keep their actual IDs
-- server-side, bound to this owner, this sender alias and this Rutgers address.
CREATE TABLE IF NOT EXISTS team_mail_access (
  owner_id TEXT NOT NULL,
  mailbox TEXT NOT NULL,
  recipient TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('cursor','opened')),
  source_id TEXT NOT NULL,
  token TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY(owner_id, mailbox, recipient, kind, source_id),
  UNIQUE(owner_id, mailbox, recipient, kind, token)
);
CREATE INDEX IF NOT EXISTS team_mail_access_expiry ON team_mail_access(expires_at);
