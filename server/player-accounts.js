import { createHmac, randomBytes } from 'node:crypto';
import { digest, hashPassword, same, verifyPassword } from './auth.js';
import { codePattern, idPattern, playerLedger, requireValue } from './player-ledger.js';
import { playerGames } from './player-games.js';
import { addDemoRequestRoutes } from './virtual-requests.js';
import { transaction } from './store.js';

const cookieLife = 7 * 24 * 60 * 60 * 1000;
const validToken = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const usernamePattern = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{2,31}$/;

export function addPlayerRoutes(app, { db, origin, csrfKey, cookieOptions, ownerCsrf, requireOwner, verifyCode }) {
  const prefix = cookieOptions.secure ? '__Host-' : '';
  const sid = prefix + 'casino-player';
  const cid = prefix + 'casino-player-csrf';
  const getUser = db.prepare('SELECT * FROM players WHERE username = ?');
  const signupById = db.prepare('SELECT id FROM players WHERE signup_id = ?');
  const getSession = db.prepare(`SELECT players.id, players.username FROM player_sessions
    JOIN players ON players.id = player_sessions.player_id WHERE token_hash = ? AND expires_at > ?`);
  const addSession = db.prepare('INSERT INTO player_sessions VALUES (?, ?, ?)');
  const removeSession = db.prepare('DELETE FROM player_sessions WHERE token_hash = ?');
  const purge = db.prepare('DELETE FROM player_sessions WHERE expires_at <= ?');
  const addPlayer = db.prepare(`INSERT INTO players(username, password_hash, created_at, signup_id, signup_bonus)
    VALUES (?, ?, ?, ?, ?) RETURNING id`);
  const codeByName = db.prepare(`SELECT signup_codes.*,
    (SELECT count(*) FROM signup_redemptions WHERE code = signup_codes.code) AS redeemed FROM signup_codes WHERE code = ?`);
  const redeem = db.prepare('INSERT INTO signup_redemptions VALUES (?, ?, ?)');
  const ledger = playerLedger(db);
  const signedIn = req => validToken(req.cookies[sid]) ? getSession.get(digest(req.cookies[sid]), Date.now()) : null;
  const requirePlayer = req => {
    const user = signedIn(req);
    requireValue(user, 401, 'Sign in with a player account.');
    return user;
  };
  const token = req => createHmac('sha256', csrfKey).update(JSON.stringify(['player', req.cookies[cid], req.cookies[sid] ?? ''])).digest('hex');
  const csrf = async req => {
    const supplied = req.headers['x-csrf-token'];
    requireValue(req.headers.origin === origin && req.headers['content-type']?.split(';')[0] === 'application/json'
      && validToken(req.cookies[cid]) && validToken(supplied) && same(token(req), supplied), 403, 'Refresh the session and try again.');
  };
  const issue = (req, reply, id) => {
    const now = Date.now();
    const raw = randomBytes(32).toString('hex');
    purge.run(now);
    if (validToken(req.cookies[sid])) removeSession.run(digest(req.cookies[sid]));
    addSession.run(digest(raw), id, now + cookieLife);
    reply.setCookie(sid, raw, { ...cookieOptions, maxAge: cookieLife / 1000 });
  };
  const games = playerGames(app, { db, ledger, requirePlayer, csrf });
  addDemoRequestRoutes(app, { db, ledger, csrf, requirePlayer, ownerCsrf, requireOwner, verifyCode, expire: games.expire });
  const auth = { preHandler: csrf, config: { rateLimit: { max: 6, timeWindow: '1 minute' } } };
  app.get('/api/player/session', async (req, reply) => {
    if (!validToken(req.cookies[cid])) {
      req.cookies[cid] = randomBytes(32).toString('hex');
      reply.setCookie(cid, req.cookies[cid], cookieOptions);
    }
    const user = signedIn(req);
    const player = user ? transaction(db, () => {
      games.expire(user.id);
      return { username: user.username, balance: ledger.balance(user.id) };
    }) : null;
    return { csrf: token(req), player };
  });
  app.post('/api/player/register', auth, async (req, reply) => {
    const { username, password, requestId, bonusCode = '' } = req.body ?? {};
    requireValue(typeof username === 'string' && usernamePattern.test(username) && typeof password === 'string' &&
      password.length >= 12 && password.length <= 256 && typeof requestId === 'string' && idPattern.test(requestId),
    400, 'Use a 3–32 character username and a password of at least 12 characters.');
    requireValue(typeof bonusCode === 'string' && bonusCode.length <= 32, 400, 'Enter a valid bonus code or leave it blank.');
    const code = bonusCode.trim().toUpperCase();
    requireValue(!code || codePattern.test(code), 400, 'Enter a valid bonus code or leave it blank.');
    const acceptRetry = async prior => {
      const retry = prior.signup_id === requestId && prior.signup_bonus === code && await verifyPassword(password, prior.password_hash);
      requireValue(retry, 409, 'That username exists. Sign in or choose a different username.');
      transaction(db, () => issue(req, reply, prior.id));
      return { ok: true };
    };
    const prior = getUser.get(username);
    if (prior) return acceptRetry(prior);
    const hash = await hashPassword(password);
    const concurrent = transaction(db, () => {
      const existing = getUser.get(username);
      if (existing) return existing;
      requireValue(!signupById.get(requestId), 409, 'This registration request was already used.');

      const now = Date.now();
      const bonus = code ? codeByName.get(code) : null;
      if (code) {
        requireValue(bonus, 400, 'Bonus code is invalid. Correct it or remove it.');
        requireValue(!bonus.disabled_at && bonus.expires_at > now, 400, 'Bonus code is disabled or expired. Remove it or use another code.');
        requireValue(bonus.redeemed < bonus.cap, 409, 'Bonus code is fully redeemed. Remove it or use another code.');
      }
      const id = addPlayer.get(username, hash, now, requestId, code).id;
      ledger.move(id, 'starting_grant', 'signup', 2_500_000);
      if (bonus) {
        redeem.run(id, code, now);
        ledger.move(id, 'signup_bonus', code, bonus.credits);
      }
      issue(req, reply, id);
      return null;
    });
    return concurrent ? acceptRetry(concurrent) : { ok: true };
  });
  app.post('/api/player/login', auth, async (req, reply) => {
    const { username, password } = req.body ?? {};
    requireValue(typeof username === 'string' && usernamePattern.test(username) && typeof password === 'string' &&
      password.length >= 1 && password.length <= 256, 400, 'Enter your username and password.');
    const user = getUser.get(username);
    const valid = await verifyPassword(password, user?.password_hash);
    requireValue(valid && user, 401, 'Invalid player sign-in details.');
    transaction(db, () => issue(req, reply, user.id));
    return { ok: true };
  });
  app.post('/api/player/logout', { preHandler: csrf }, async (req, reply) => {
    requirePlayer(req);
    removeSession.run(digest(req.cookies[sid]));
    reply.clearCookie(sid, cookieOptions);
    return { ok: true };
  });
}
