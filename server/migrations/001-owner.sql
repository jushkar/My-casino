CREATE TABLE owner (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  totp_secret TEXT NOT NULL,
  last_step INTEGER NOT NULL
) STRICT;

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES owner(id),
  expires_at INTEGER NOT NULL
) STRICT;

CREATE TABLE wallet_routes (
  route TEXT PRIMARY KEY,
  revision INTEGER NOT NULL DEFAULT 0,
  identifier TEXT,
  status TEXT NOT NULL DEFAULT 'disabled' CHECK (status IN ('enabled', 'disabled', 'archived')),
  fee INTEGER NOT NULL DEFAULT 0,
  minimum INTEGER NOT NULL DEFAULT 0,
  maximum INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE wallet_history (
  route TEXT NOT NULL REFERENCES wallet_routes(route),
  revision INTEGER NOT NULL,
  request_id TEXT NOT NULL UNIQUE,
  request_hash TEXT NOT NULL,
  actor TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  reason TEXT NOT NULL,
  identifier TEXT,
  status TEXT NOT NULL,
  fee INTEGER NOT NULL,
  minimum INTEGER NOT NULL,
  maximum INTEGER NOT NULL,
  PRIMARY KEY (route, revision)
) STRICT;

CREATE TRIGGER history_no_update BEFORE UPDATE ON wallet_history
BEGIN SELECT RAISE(ABORT, 'Wallet history is immutable'); END;

CREATE TRIGGER history_no_delete BEFORE DELETE ON wallet_history
BEGIN SELECT RAISE(ABORT, 'Wallet history is immutable'); END;

INSERT INTO wallet_routes (route) VALUES
  ('BTC/bitcoin'), ('ETH/ethereum'), ('USDT/ethereum'), ('USDT/bsc'),
  ('BNB/bsc'), ('SOL/solana'), ('GRAM/ton');

UPDATE wallet_routes SET identifier = 'DEMO_USDT_ETH', status = 'enabled' WHERE route = 'USDT/ethereum';
UPDATE wallet_routes SET identifier = 'DEMO_USDT_BSC', status = 'enabled' WHERE route = 'USDT/bsc';

INSERT INTO wallet_history (route, revision, request_id, request_hash, actor, changed_at, reason, identifier, status, fee, minimum, maximum)
SELECT route, revision, 'seed:' || route, '', 'System', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'Initial demo identifier',
       identifier, status, fee, minimum, maximum
FROM wallet_routes WHERE identifier IS NOT NULL;
