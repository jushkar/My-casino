import { randomUUID } from 'node:crypto';
import { codePattern, credits, demoIdentifier, idPattern, requireValue, wholeCredits } from './player-ledger.js';
import { transaction } from './store.js';

export function addDemoRequestRoutes(app, { db, ledger, csrf, requirePlayer, ownerCsrf, requireOwner, verifyCode, expire }) {
  const codeList = db.prepare(`SELECT signup_codes.*, (SELECT COUNT(*) FROM signup_redemptions
    WHERE signup_redemptions.code = signup_codes.code) AS redeemed FROM signup_codes ORDER BY created_at DESC, code`);
  const codeExists = db.prepare('SELECT 1 FROM signup_codes WHERE code = ?');
  const addCode = db.prepare('INSERT INTO signup_codes (code, credits, expires_at, cap, created_at) VALUES (?, ?, ?, ?, ?)');
  const disableCode = db.prepare('UPDATE signup_codes SET disabled_at = ? WHERE code = ? AND disabled_at IS NULL');
  const routes = db.prepare('SELECT route, identifier, revision, status, demoWithdrawal, fee, minimum, maximum FROM wallet_routes ORDER BY rowid');
  const routeByName = db.prepare('SELECT * FROM wallet_routes WHERE route = ?');
  const playerRequests = db.prepare('SELECT * FROM withdrawal_requests WHERE player_id = ? ORDER BY rowid DESC');
  const ownerRequests = db.prepare(`SELECT withdrawal_requests.*, players.username, withdrawal_decisions.actor, withdrawal_decisions.reason
    FROM withdrawal_requests JOIN players ON players.id = withdrawal_requests.player_id
    LEFT JOIN withdrawal_decisions ON withdrawal_decisions.request_id = withdrawal_requests.id
    ORDER BY (withdrawal_requests.status = 'pending') DESC, withdrawal_requests.rowid DESC`);
  const byRequestId = db.prepare('SELECT * FROM withdrawal_requests WHERE player_id = ? AND request_id = ?');
  const byId = db.prepare(`SELECT withdrawal_requests.*, withdrawal_decisions.reason
    FROM withdrawal_requests LEFT JOIN withdrawal_decisions ON withdrawal_decisions.request_id = withdrawal_requests.id
    WHERE withdrawal_requests.id = ?`);
  const insert = db.prepare(`INSERT INTO withdrawal_requests
    (id, player_id, request_id, route, route_revision, amount, fee, minimum, maximum, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`);
  const decision = db.prepare('INSERT INTO withdrawal_decisions VALUES (?, ?, ?, ?, ?)');
  const update = db.prepare('UPDATE withdrawal_requests SET status = ?, decided_at = ? WHERE id = ?');

  const availability = row => {
    if (row.status !== 'enabled' || !demoIdentifier.test(row.identifier ?? '')) return 'Route unavailable';
    if (!row.demoWithdrawal) return 'Virtual requests disabled for this route';
    if (row.maximum < 1) return 'No positive amount is allowed';
    return null;
  };
  const asRequest = row => ({
    id: row.id, route: row.route, revision: row.route_revision, amount: credits(row.amount), fee: credits(row.fee),
    total: credits(row.amount + row.fee), minimum: credits(row.minimum), maximum: credits(row.maximum),
    status: row.status, createdAt: row.created_at, decidedAt: row.decided_at,
    ...(row.username ? { username: row.username, actor: row.actor, reason: row.reason } : {}),
  });
  const ownerWrite = { preHandler: ownerCsrf, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };
  const playerWrite = { preHandler: csrf, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };
  const fresh = (actor, value) => {
    requireValue(typeof value === 'string' && /^\d{6}$/.test(value), 400, 'Enter a six-digit authenticator code.');
    verifyCode(actor, value);
  };
  app.get('/api/owner/signup-codes', async req => {
    requireOwner(req);
    return { codes: codeList.all().map(row => ({ ...row, credits: credits(row.credits) })) };
  });
  app.post('/api/owner/signup-codes', ownerWrite, async req => transaction(db, () => {
    const actor = requireOwner(req);
    const { code, amount, expiry, cap, mfa } = req.body ?? {};
    requireValue(typeof code === 'string' && codePattern.test(code) && wholeCredits(amount) && amount > 0 &&
      Number.isSafeInteger(expiry) && expiry > Date.now() && expiry <= 8_640_000_000_000_000 &&
      Number.isInteger(cap) && cap > 0 && cap <= 1_000_000, 400, 'Enter a valid code, amount, future expiry and redemption cap.');
    requireValue(!codeExists.get(code), 409, 'That code already exists.');
    fresh(actor, mfa);
    addCode.run(code, amount * 100, expiry, cap, Date.now());
    return { ok: true };
  }));
  app.post('/api/owner/signup-codes/:code/disable', ownerWrite, async req => transaction(db, () => {
    const actor = requireOwner(req);
    requireValue(codeExists.get(req.params.code), 404, 'Code not found.');
    fresh(actor, req.body?.mfa);
    disableCode.run(Date.now(), req.params.code);
    return { ok: true };
  }));

  app.get('/api/player/requests', async req => {
    const player = requirePlayer(req);
    return { requests: playerRequests.all(player.id).map(asRequest), routes: routes.all().map(row => ({
      route: row.route, revision: row.revision, fee: row.fee, minimum: row.minimum, maximum: row.maximum,
      unavailable: availability(row),
    })) };
  });
  app.post('/api/player/requests', playerWrite, async req => transaction(db, () => {
    const player = requirePlayer(req);
    expire(player.id);
    const { route, revision, amount, requestId } = req.body ?? {};
    requireValue(typeof route === 'string' && Number.isSafeInteger(revision) && revision >= 0 &&
      wholeCredits(amount) && amount > 0 && typeof requestId === 'string' && idPattern.test(requestId),
    400, 'Choose a route and enter a positive whole-credit amount.');
    const previous = byRequestId.get(player.id, requestId);
    if (previous) {
      requireValue(previous.route === route && previous.route_revision === revision && previous.amount === amount * 100,
        409, 'This request ID was already used.');
      return { request: asRequest(previous), balance: ledger.balance(player.id) };
    }
    const terms = routeByName.get(route);
    requireValue(terms, 404, 'Unknown network route.');
    requireValue(terms.revision === revision, 409, 'Route terms changed. Refresh and review the new terms.');
    const unavailable = availability(terms);
    requireValue(!unavailable, 409, unavailable);
    requireValue(amount >= terms.minimum && amount <= terms.maximum, 400, 'Amount is outside the route limits.');
    const id = randomUUID();
    ledger.move(player.id, 'request_reserved', id, -(amount + terms.fee) * 100);
    insert.run(id, player.id, requestId, route, revision, amount * 100, terms.fee * 100, terms.minimum * 100, terms.maximum * 100, Date.now());
    return { request: asRequest(byId.get(id)), balance: ledger.balance(player.id) };
  }));
  app.get('/api/owner/withdrawal-requests', async req => {
    requireOwner(req);
    return { requests: ownerRequests.all().map(asRequest) };
  });
  app.post('/api/owner/withdrawal-requests/:id', ownerWrite, async req => transaction(db, () => {
    const actor = requireOwner(req);
    const row = byId.get(req.params.id);
    requireValue(row, 404, 'Request not found.');
    const { status, reason, mfa } = req.body ?? {};
    const note = typeof reason === 'string' ? reason.trim() : '';
    requireValue(['approved', 'rejected'].includes(status) && note.length >= 1 && note.length <= 240, 400, 'Choose a decision and enter a reason.');
    if (row.status !== 'pending') {
      requireValue(row.status === status && row.reason === note, 409, 'This request already has a decision.');
      return { request: asRequest(row) };
    }
    fresh(actor, mfa);
    ledger.move(row.player_id, status === 'approved' ? 'request_approved' : 'request_released', row.id,
      status === 'approved' ? 0 : row.amount + row.fee);
    const now = Date.now();
    decision.run(row.id, status, actor.username, note, now);
    update.run(status, now, row.id);
    return { request: asRequest(byId.get(row.id)) };
  }));
}
