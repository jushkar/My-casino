CREATE TABLE players (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  signup_id TEXT NOT NULL UNIQUE,
  signup_bonus TEXT NOT NULL,
  balance INTEGER NOT NULL DEFAULT 0 CHECK(balance BETWEEN 0 AND 9000000000000000)
) STRICT;

CREATE TABLE player_sessions (
  token_hash TEXT PRIMARY KEY,
  player_id INTEGER NOT NULL REFERENCES players(id),
  expires_at INTEGER NOT NULL
) STRICT;

CREATE TABLE player_movements (
  id INTEGER PRIMARY KEY,
  player_id INTEGER NOT NULL REFERENCES players(id),
  kind TEXT NOT NULL CHECK(kind IN ('starting_grant','signup_bonus','game_stake','game_payout','request_reserved','request_approved','request_released')),
  reference TEXT NOT NULL,
  delta INTEGER NOT NULL,
  balance_after INTEGER NOT NULL CHECK(balance_after >= 0),
  created_at INTEGER NOT NULL,
  UNIQUE(player_id, kind, reference)
) STRICT;
CREATE TRIGGER player_movements_no_update BEFORE UPDATE ON player_movements
BEGIN SELECT RAISE(ABORT, 'Credit movements are immutable'); END;
CREATE TRIGGER player_movements_no_delete BEFORE DELETE ON player_movements
BEGIN SELECT RAISE(ABORT, 'Credit movements are immutable'); END;

CREATE TABLE signup_codes (
  code TEXT PRIMARY KEY,
  credits INTEGER NOT NULL CHECK(credits > 0),
  expires_at INTEGER NOT NULL,
  cap INTEGER NOT NULL CHECK(cap > 0),
  created_at INTEGER NOT NULL,
  disabled_at INTEGER
) STRICT;
CREATE TABLE signup_redemptions (
  player_id INTEGER PRIMARY KEY REFERENCES players(id),
  code TEXT NOT NULL REFERENCES signup_codes(code),
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX signup_redemptions_by_code ON signup_redemptions(code);

CREATE TABLE player_rounds (
  id TEXT PRIMARY KEY,
  player_id INTEGER NOT NULL REFERENCES players(id),
  game TEXT NOT NULL,
  stake INTEGER NOT NULL CHECK(stake > 0),
  payout INTEGER NOT NULL DEFAULT 0 CHECK(payout >= 0),
  revision INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK(status IN ('active','settled')),
  state TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE UNIQUE INDEX player_one_active_round ON player_rounds(player_id) WHERE status = 'active';
CREATE INDEX player_rounds_by_game ON player_rounds(player_id, game, created_at DESC);
CREATE TABLE player_commands (
  player_id INTEGER NOT NULL REFERENCES players(id),
  request_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  round_id TEXT NOT NULL REFERENCES player_rounds(id),
  PRIMARY KEY(player_id, request_id)
) STRICT;

CREATE TABLE withdrawal_requests (
  id TEXT PRIMARY KEY,
  player_id INTEGER NOT NULL REFERENCES players(id),
  request_id TEXT NOT NULL,
  route TEXT NOT NULL REFERENCES wallet_routes(route),
  route_revision INTEGER NOT NULL,
  amount INTEGER NOT NULL CHECK(amount > 0),
  fee INTEGER NOT NULL CHECK(fee >= 0),
  minimum INTEGER NOT NULL,
  maximum INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected')),
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  UNIQUE(player_id, request_id)
) STRICT;
CREATE INDEX withdrawal_by_player ON withdrawal_requests(player_id, created_at DESC);
CREATE TABLE withdrawal_decisions (
  request_id TEXT PRIMARY KEY REFERENCES withdrawal_requests(id),
  decision TEXT NOT NULL CHECK(decision IN ('approved','rejected')),
  actor TEXT NOT NULL,
  reason TEXT NOT NULL,
  decided_at INTEGER NOT NULL
) STRICT;
CREATE TRIGGER withdrawal_decisions_no_update BEFORE UPDATE ON withdrawal_decisions
BEGIN SELECT RAISE(ABORT, 'Withdrawal decisions are immutable'); END;
CREATE TRIGGER withdrawal_decisions_no_delete BEFORE DELETE ON withdrawal_decisions
BEGIN SELECT RAISE(ABORT, 'Withdrawal decisions are immutable'); END;
