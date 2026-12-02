export function requireValue(condition, statusCode, message) {
  if (!condition) throw Object.assign(new Error(message), { statusCode });
}

export const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const codePattern = /^[A-Z0-9][A-Z0-9_-]{2,31}$/;
export const demoIdentifier = /^DEMO_[A-Z0-9][A-Z0-9_-]{0,63}$/;
export const wholeCredits = value => Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000;
export const credits = cents => cents / 100;

export function playerLedger(db) {
  const balance = db.prepare('SELECT balance FROM players WHERE id = ?');
  const update = db.prepare(`UPDATE players SET balance = balance + ? WHERE id = ?
    AND balance + ? BETWEEN 0 AND 9000000000000000 RETURNING balance`);
  const insert = db.prepare(`INSERT INTO player_movements
    (player_id, kind, reference, delta, balance_after, created_at) VALUES (?, ?, ?, ?, ?, ?)`);

  return {
    balance: id => credits(balance.get(id).balance),
    move(id, kind, reference, delta) {
      requireValue(Number.isSafeInteger(delta), 400, 'Credit amount is out of range.');
      const row = update.get(delta, id, delta);
      requireValue(row, 409, delta < 0 ? 'Insufficient available virtual credits.' : 'Credit balance is out of range.');
      insert.run(id, kind, reference, delta, row.balance, Date.now());
    },
  };
}
