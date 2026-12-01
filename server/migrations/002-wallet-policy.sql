ALTER TABLE sessions ADD COLUMN last_seen_at INTEGER NOT NULL DEFAULT 0;
UPDATE sessions SET last_seen_at = expires_at - 28800000;

ALTER TABLE wallet_routes ADD COLUMN demoDeposit INTEGER NOT NULL DEFAULT 0 CHECK (demoDeposit IN (0, 1));
ALTER TABLE wallet_routes ADD COLUMN demoWithdrawal INTEGER NOT NULL DEFAULT 0 CHECK (demoWithdrawal IN (0, 1));
ALTER TABLE wallet_history ADD COLUMN demoDeposit INTEGER NOT NULL DEFAULT 0 CHECK (demoDeposit IN (0, 1));
ALTER TABLE wallet_history ADD COLUMN demoWithdrawal INTEGER NOT NULL DEFAULT 0 CHECK (demoWithdrawal IN (0, 1));
ALTER TABLE wallet_history ADD COLUMN action TEXT NOT NULL DEFAULT 'settings';

DROP TRIGGER history_no_update;
WITH previous AS (
  SELECT route, revision,
    lag(identifier) OVER (PARTITION BY route ORDER BY revision) AS identifier,
    lag(status, 1, 'disabled') OVER (PARTITION BY route ORDER BY revision) AS status
  FROM wallet_history
)
UPDATE wallet_history AS current
SET action = CASE
    WHEN current.revision = 0 THEN 'seed'
    WHEN current.identifier IS NOT previous.identifier AND previous.identifier IS NULL THEN 'add'
    WHEN current.identifier IS NOT previous.identifier THEN 'replace'
    WHEN current.status IS NOT previous.status THEN current.status
    ELSE 'settings'
  END
FROM previous
WHERE current.route = previous.route AND current.revision = previous.revision;
CREATE TRIGGER history_no_update BEFORE UPDATE ON wallet_history
BEGIN SELECT RAISE(ABORT, 'Wallet history is immutable'); END;
