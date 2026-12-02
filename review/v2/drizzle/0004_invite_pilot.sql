CREATE TABLE invite_pilot_codes (
  hash TEXT PRIMARY KEY NOT NULL,
  quota_calls INTEGER NOT NULL CHECK (quota_calls BETWEEN 1 AND 100),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER,
  is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1))
);
--> statement-breakpoint
CREATE TABLE invite_pilot_accounts (
  id TEXT PRIMARY KEY NOT NULL CHECK (id GLOB 'pilot-*'),
  code_hash TEXT NOT NULL UNIQUE REFERENCES invite_pilot_codes(hash),
  handle TEXT NOT NULL UNIQUE,
  quota_calls INTEGER NOT NULL CHECK (quota_calls BETWEEN 0 AND 100),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),
  credential_id TEXT NOT NULL UNIQUE,
  credential_key TEXT NOT NULL,
  sign_count INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  last_login_at INTEGER
);
--> statement-breakpoint
CREATE UNIQUE INDEX invite_pilot_one_admin ON invite_pilot_accounts(is_admin) WHERE is_admin=1;
--> statement-breakpoint
CREATE TABLE invite_pilot_challenges (
  hash TEXT PRIMARY KEY NOT NULL,
  flow TEXT NOT NULL CHECK (flow IN ('register', 'login')),
  challenge TEXT NOT NULL,
  account_id TEXT,
  handle TEXT,
  code_hash TEXT,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX invite_pilot_challenges_expiration ON invite_pilot_challenges(expires_at);
--> statement-breakpoint
CREATE TABLE invite_pilot_sessions (
  hash TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES invite_pilot_accounts(id),
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX invite_pilot_sessions_account ON invite_pilot_sessions(account_id);
--> statement-breakpoint
CREATE INDEX invite_pilot_sessions_expiration ON invite_pilot_sessions(expires_at);
--> statement-breakpoint
CREATE TABLE invite_pilot_rate (
  key TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  hits INTEGER NOT NULL,
  PRIMARY KEY (key, window_start)
);
--> statement-breakpoint
CREATE INDEX invite_pilot_rate_expiration ON invite_pilot_rate(window_start);
--> statement-breakpoint
CREATE TABLE invite_pilot_usage (
  attempt_id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES invite_pilot_accounts(id),
  reserved_micro INTEGER NOT NULL CHECK (reserved_micro = 1000000)
);
--> statement-breakpoint
CREATE INDEX invite_pilot_usage_account ON invite_pilot_usage(account_id);
--> statement-breakpoint
CREATE TRIGGER invite_pilot_reservation_guard
BEFORE INSERT ON generation_cost_reservations
WHEN EXISTS (
  SELECT 1 FROM generation_attempts
  WHERE id = NEW.attempt_id AND owner_id GLOB 'pilot-*'
)
BEGIN
  SELECT RAISE(IGNORE)
  WHERE NEW.currency <> 'CNY' OR NEW.reserved_micro <> 1000000 OR NOT EXISTS (
    SELECT 1 FROM generation_attempts AS attempt
    JOIN invite_pilot_accounts AS account ON account.id = attempt.owner_id
    WHERE attempt.id = NEW.attempt_id AND account.enabled = 1
      AND account.quota_calls > (
        SELECT COUNT(*) FROM invite_pilot_usage WHERE account_id = account.id
      )
  );
END;
--> statement-breakpoint
CREATE TRIGGER invite_pilot_reservation_ledger
AFTER INSERT ON generation_cost_reservations
WHEN EXISTS (
  SELECT 1 FROM generation_attempts
  WHERE id = NEW.attempt_id AND owner_id GLOB 'pilot-*'
)
BEGIN
  INSERT INTO invite_pilot_usage(attempt_id, account_id, reserved_micro)
  SELECT NEW.attempt_id, owner_id, NEW.reserved_micro
  FROM generation_attempts WHERE id = NEW.attempt_id;
END;
