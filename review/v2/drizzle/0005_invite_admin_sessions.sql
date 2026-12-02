CREATE TABLE invite_pilot_admin_sessions (
  hash TEXT PRIMARY KEY NOT NULL,
  credential_version TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
