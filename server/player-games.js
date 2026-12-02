import { randomUUID } from 'node:crypto';
import { digest } from './auth.js';
import { finishDue, games, playAction, startGame, viewRound } from './game-rules.js';
import { idPattern, requireValue } from './player-ledger.js';
import { transaction } from './store.js';

const fields = {
  crash: ['autoTarget'], dice: ['target', 'over'], mines: ['mines'], roulette: ['spot'],
  blackjack: [], baccarat: ['side', 'pair'], plinko: ['rows', 'risk'], keno: ['numbers'], wheel: ['count', 'risk'],
};

export function playerGames(app, { db, ledger, requirePlayer, csrf }) {
  const byId = db.prepare('SELECT * FROM player_rounds WHERE id = ? AND player_id = ?');
  const latest = db.prepare('SELECT * FROM player_rounds WHERE player_id = ? AND game = ? ORDER BY rowid DESC LIMIT 1');
  const pending = db.prepare("SELECT * FROM player_rounds WHERE player_id = ? AND status = 'active'");
  const insert = db.prepare(`INSERT INTO player_rounds
    (id, player_id, game, stake, payout, status, state, created_at, expires_at) VALUES (?, ?, ?, ?, 0, 'active', ?, ?, ?)`);
  const update = db.prepare(`UPDATE player_rounds SET status = ?, stake = ?, payout = ?, state = ?,
    expires_at = ?, revision = revision + 1 WHERE id = ?`);
  const replay = db.prepare('SELECT fingerprint, round_id FROM player_commands WHERE player_id = ? AND request_id = ?');
  const record = db.prepare('INSERT INTO player_commands VALUES (?, ?, ?, ?)');

  function apply(row, result, reference) {
    const extra = result.extraStake ?? 0;
    if (extra) ledger.move(row.player_id, 'game_stake', reference, -extra);
    if (result.status === 'settled') ledger.move(row.player_id, 'game_payout', row.id, result.payout);
    update.run(result.status, row.stake + extra, result.payout ?? 0, JSON.stringify(result.state),
      result.expiresAt ?? row.expires_at, row.id);
  }
  function expire(id, now = Date.now()) {
    const row = pending.get(id);
    if (!row) return;
    const result = finishDue(row, JSON.parse(row.state), now);
    if (result) apply(row, result);
  }
  function state(id, row, now) {
    const active = pending.get(id);
    return { balance: ledger.balance(id), round: row ? viewRound(row, now) : null,
      activeGame: active?.game ?? null };
  }

  app.get('/api/player/games/:game', async req => {
    const { game } = req.params;
    requireValue(games.includes(game), 404, 'Unknown game.');
    return transaction(db, () => {
      const id = requirePlayer(req).id;
      const now = Date.now();
      expire(id, now);
      return state(id, latest.get(id, game), now);
    });
  });
  app.post('/api/player/games/:game', {
    preHandler: csrf, config: { rateLimit: { max: 180, timeWindow: '1 minute' } },
  }, async req => {
    const { game } = req.params;
    requireValue(games.includes(game), 404, 'Unknown game.');
    const input = req.body ?? {};
    const { action, requestId } = input;
    const allowed = action === 'start' ? ['action', 'requestId', 'stake', ...fields[game]]
      : ['action', 'requestId', 'roundId', 'revision', ...(action === 'pick' ? ['tile'] : [])];
    requireValue(typeof requestId === 'string' && idPattern.test(requestId) &&
      Object.keys(input).every(key => allowed.includes(key)) && typeof action === 'string', 400, 'Invalid game command.');
    const fingerprint = digest(JSON.stringify([game, allowed.map(key => input[key])]));
    return transaction(db, () => {
      const id = requirePlayer(req).id;
      const now = Date.now();
      expire(id, now);
      const previous = replay.get(id, requestId);
      if (previous) {
        requireValue(previous.fingerprint === fingerprint, 409, 'This game command was already used.');
        return state(id, byId.get(previous.round_id, id), now);
      }

      let row;
      if (action === 'start') {
        requireValue(!pending.get(id), 409, 'Finish or leave your active game first.');
        const cents = Math.round(input.stake * 100);
        requireValue(typeof input.stake === 'number' && cents >= 1 && cents <= 10_000_000 &&
          input.stake === cents / 100, 400, 'Enter a stake from 0.01 to 100,000 credits with up to two decimals.');
        const result = startGame(game, input, cents, now);
        const round = randomUUID();
        ledger.move(id, 'game_stake', round, -cents);
        insert.run(round, id, game, cents, JSON.stringify(result.state), now, result.expiresAt ?? now);
        row = byId.get(round, id);
        if (result.status === 'settled') apply(row, result, 'extra:' + requestId);
      } else {
        requireValue(typeof input.roundId === 'string' && idPattern.test(input.roundId) &&
          Number.isSafeInteger(input.revision) && input.revision >= 0, 400, 'Invalid round reference.');
        row = byId.get(input.roundId, id);
        requireValue(row?.game === game, 404, 'Round not found.');
        if (row.status === 'settled') return state(id, row, now);
        requireValue(row.revision === input.revision, 409, 'This round changed. Refresh its state before acting.');
        apply(row, playAction(row, JSON.parse(row.state), input, now), 'extra:' + requestId);
      }
      record.run(id, requestId, fingerprint, row.id);
      return state(id, byId.get(row.id, id), now);
    });
  });

  return { expire };
}
