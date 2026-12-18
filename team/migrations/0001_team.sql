-- Dedicated D1 database. Never apply to the production database.
CREATE TABLE team_members (
  email TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL UNIQUE,
  alias_id TEXT NOT NULL UNIQUE,
  instructor_hash TEXT UNIQUE,
  student_hash TEXT UNIQUE,
  issued_at INTEGER NOT NULL DEFAULT 0,
  challenge TEXT,
  attempts INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX team_session_lookup ON profile_sessions(token_hash);
CREATE TABLE team_throttle (
  bucket TEXT PRIMARY KEY,
  hits INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX team_throttle_expiry ON team_throttle(expires_at);
