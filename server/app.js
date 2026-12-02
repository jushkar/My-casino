import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import serveStatic from '@fastify/static';
import { createHmac, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { codeStep, digest, hashPassword, verifyPassword, newSecret, same, secretBox } from './auth.js';
import { addPlayerRoutes } from './player-accounts.js';
import { openStore, transaction } from './store.js';

const sessionLifetime = 8 * 60 * 60 * 1000;
const idleLimit = 30 * 60 * 1000;
const identifierPattern = /^DEMO_[A-Z0-9][A-Z0-9_-]{0,63}$/;
const codePattern = /^\d{6}$/;
const hexPattern = /^[a-f0-9]{64}$/;
const gamePaths = ['/crash', '/dice', '/mines', '/roulette', '/blackjack', '/baccarat', '/plinko', '/keno', '/wheel'];
const networkNames = { bitcoin: 'Bitcoin', ethereum: 'Ethereum', bsc: 'BNB Smart Chain (BSC)', solana: 'Solana', ton: 'TON' };

function requireValue(condition, statusCode, message) {
  if (!condition) throw Object.assign(new Error(message), { statusCode });
}
const isText = (value, min, max) => typeof value === 'string' && value.length >= min && value.length <= max;

export function buildApp({ origin, filename, key, bootstrap, dist }) {
  const app = Fastify({ logger: false, bodyLimit: 8192 });
  const db = openStore(filename);
  const box = secretBox(key);
  const csrfKey = randomBytes(32);
  const secure = origin.startsWith('https:');
  const prefix = secure ? '__Host-' : '';
  const sessionCookie = prefix + 'casino-owner';
  const csrfCookie = prefix + 'casino-csrf';
  const cookieOptions = { secure, httpOnly: true, sameSite: 'strict', path: '/' };
  const owner = db.prepare('SELECT * FROM owner WHERE id = 1');
  const advanceCode = db.prepare('UPDATE owner SET last_step = ? WHERE id = 1');
  const touchSession = db.prepare(`UPDATE sessions SET last_seen_at = max(last_seen_at, ?)
    WHERE token_hash = ? AND expires_at > ? AND last_seen_at > ? RETURNING owner_id`);
  const updatePassword = db.prepare('UPDATE owner SET password_hash = ? WHERE id = 1 AND password_hash = ?');
  const lookupWallet = db.prepare('SELECT * FROM wallet_routes WHERE route = ?');
  const lookupRequest = db.prepare('SELECT route, revision, request_hash FROM wallet_history WHERE request_id = ?');
  const selectHistory = db.prepare(`SELECT current.revision, current.actor, current.changed_at, current.reason,
    current.action, current.identifier, current.status, current.fee, current.minimum, current.maximum,
    current.demoDeposit, current.demoWithdrawal, previous.identifier AS previousIdentifier
    FROM wallet_history AS current LEFT JOIN wallet_history AS previous
      ON previous.route = current.route AND previous.revision = current.revision - 1
    WHERE current.route = ? AND current.revision < ? ORDER BY current.revision DESC LIMIT 51`);
  const selectWallets = db.prepare('SELECT * FROM wallet_routes ORDER BY rowid');
  const updateWallet = db.prepare(`UPDATE wallet_routes SET revision = ?, identifier = ?, status = ?, fee = ?,
    minimum = ?, maximum = ?, demoDeposit = ?, demoWithdrawal = ? WHERE route = ?`);
  const addHistory = db.prepare(`INSERT INTO wallet_history
    (route, revision, request_id, request_hash, actor, changed_at, reason, identifier, status, fee, minimum, maximum,
      demoDeposit, demoWithdrawal, action) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const saveSession = db.prepare('INSERT INTO sessions (token_hash, owner_id, expires_at, last_seen_at) VALUES (?, 1, ?, ?)');
  const deleteSession = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const purgeSessions = db.prepare('DELETE FROM sessions WHERE expires_at <= ? OR last_seen_at <= ?');
  const insertOwner = db.prepare('INSERT INTO owner VALUES (1, ?, ?, ?, ?)');

  app.addHook('onClose', async () => db.close());
  app.register(cookie);
  app.register(rateLimit, { global: false });
  if (dist) app.register(serveStatic, { root: dist, index: 'index.html', redirect: false });
  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff').header('Referrer-Policy', 'no-referrer');
    if (req.url.startsWith('/api/') || req.url.startsWith('/owner')) reply.header('Cache-Control', 'no-store, private');
    if (req.url.startsWith('/owner')) {
      reply.header('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    }
    return payload;
  });
  app.setErrorHandler((error, _req, reply) => {
    const status = error.statusCode ?? 500;
    return reply.code(status).send({ error: status >= 500 ? 'Service unavailable' : error.message });
  });

  const sessionHash = req => digest(req.cookies[sessionCookie] ?? '');
  const signedIn = req => {
    if (!hexPattern.test(req.cookies[sessionCookie] ?? '')) return null;
    const now = Date.now();
    return touchSession.get(now, sessionHash(req), now, now - idleLimit) ? owner.get() : null;
  };
  const requireOwner = req => {
    const actor = signedIn(req);
    requireValue(actor, 401, 'Sign in to continue.');
    return actor;
  };
  const csrfToken = req => createHmac('sha256', csrfKey)
    .update(JSON.stringify([req.cookies[csrfCookie], req.cookies[sessionCookie] ?? ''])).digest('hex');
  const csrf = async req => {
    const token = req.headers['x-csrf-token'];
    requireValue(req.headers.origin === origin && req.headers['content-type']?.split(';')[0] === 'application/json'
      && hexPattern.test(req.cookies[csrfCookie] ?? '') && typeof token === 'string'
      && hexPattern.test(token) && same(token, csrfToken(req)), 403, 'Request rejected. Refresh the page and try again.');
  };
  const authWrite = { preHandler: csrf, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } };
  const createSession = (req, reply) => {
    const token = randomBytes(32).toString('hex');
    const now = Date.now();
    purgeSessions.run(now, now - idleLimit);
    deleteSession.run(sessionHash(req));
    saveSession.run(digest(token), now + sessionLifetime, now);
    reply.setCookie(sessionCookie, token, { ...cookieOptions, maxAge: sessionLifetime / 1000 });
  };
  const checkBootstrap = value => {
    requireValue(!owner.get() && bootstrap, 409, 'First-owner setup is unavailable.');
    requireValue(isText(value, 1, 1024) && same(value, bootstrap), 403, 'Invalid setup secret.');
  };
  const verifyCode = (actor, code) => {
    const step = codePattern.test(code ?? '') ? codeStep(box.open(actor.totp_secret), code, actor.last_step) : null;
    requireValue(step !== null, 403, 'Enter a fresh authenticator code. If this code expired or was already used, wait for the next code and retry.');
    advanceCode.run(step);
  };

  app.after(() => {
    addPlayerRoutes(app, { db, origin, csrfKey, cookieOptions, ownerCsrf: csrf, requireOwner, verifyCode });
    if (dist) {
      for (const path of gamePaths) app.get(path, (_req, reply) => reply.redirect('/#' + path));
    }
    for (const [path, file, type] of [
      ['/owner', 'owner.html', 'text/html'],
      ['/owner/panel.js', 'owner.js', 'application/javascript'],
      ['/owner/demo.js', 'owner-demo.js', 'application/javascript'],
      ['/owner/panel.css', 'owner.css', 'text/css'],
    ]) {
      app.get(path, async (_req, reply) => reply.type(type).send(await readFile(new URL(file, import.meta.url))));
    }
    app.get('/api/owner/session', async (req, reply) => {
      if (!hexPattern.test(req.cookies[csrfCookie] ?? '')) {
        req.cookies[csrfCookie] = randomBytes(32).toString('hex');
        reply.setCookie(csrfCookie, req.cookies[csrfCookie], cookieOptions);
      }
      return { csrf: csrfToken(req), username: signedIn(req)?.username ?? null, setupAvailable: Boolean(!owner.get() && bootstrap) };
    });
    app.post('/api/owner/setup/start', authWrite, async req => {
      checkBootstrap(req.body?.bootstrap);
      const secret = newSecret();
      return { secret, enrollment: box.seal(JSON.stringify({ secret, expires: Date.now() + 600_000, nonce: req.cookies[csrfCookie] })) };
    });
    app.post('/api/owner/setup/finish', authWrite, async (req, reply) => {
      const { bootstrap: value, username, password, enrollment, code } = req.body ?? {};
      checkBootstrap(value);
      requireValue(isText(username, 1, 48) && /^[\w.@-]+$/.test(username) && isText(password, 12, 256)
        && isText(enrollment, 1, 512) && typeof code === 'string' && codePattern.test(code), 400, 'Check your username, password and code.');
      let pending;
      try { pending = JSON.parse(box.open(enrollment)); } catch { /* Invalid enrollment. */ }
      requireValue(pending?.expires > Date.now() && pending?.nonce === req.cookies[csrfCookie], 400, 'Setup expired. Start setup again.');
      const step = codeStep(pending.secret, code);
      requireValue(step !== null, 403, 'Invalid authenticator code.');
      const hash = await hashPassword(password);
      return transaction(db, () => {
        checkBootstrap(value);
        insertOwner.run(username, hash, box.seal(pending.secret), step);
        createSession(req, reply);
        return { ok: true };
      });
    });
    app.post('/api/owner/login', authWrite, async (req, reply) => {
      const { username, password, code } = req.body ?? {};
      requireValue(isText(username, 1, 48) && isText(password, 1, 256) && typeof code === 'string' && codePattern.test(code), 400, 'Check your sign-in details.');
      const actor = owner.get();
      const valid = await verifyPassword(password, actor?.password_hash);
      requireValue(actor && valid && same(actor.username, username), 401, 'Invalid sign-in details.');
      const upgrade = actor.password_hash.startsWith('v2:') ? null : await hashPassword(password);
      return transaction(db, () => {
        verifyCode(owner.get(), code);
        if (upgrade) updatePassword.run(upgrade, actor.password_hash);
        createSession(req, reply);
        return { ok: true };
      });
    });
    app.post('/api/owner/logout', { preHandler: csrf }, async (req, reply) => {
      requireOwner(req);
      deleteSession.run(sessionHash(req));
      reply.clearCookie(sessionCookie, cookieOptions);
      return { ok: true };
    });

    const withLabels = row => {
      const [asset, network] = row.route.split('/');
      return { ...row, asset, network, networkLabel: networkNames[network] };
    };
    app.get('/api/wallets', async () => ({
      routes: selectWallets.all().filter(row => row.status === 'enabled' && identifierPattern.test(row.identifier ?? '')).map(withLabels).map(({ route, asset, network, networkLabel, identifier }) => ({ route, asset, network, networkLabel, identifier })),
    }));
    app.get('/api/owner/wallets', async req => {
      requireOwner(req);
      return { routes: selectWallets.all().map(withLabels) };
    });
    app.get('/api/owner/wallets/:asset/:network/history', async req => {
      requireOwner(req);
      const route = req.params.asset + '/' + req.params.network;
      requireValue(lookupWallet.get(route), 404, 'Unknown network route.');
      const before = req.query.before === undefined ? Number.MAX_SAFE_INTEGER : Number(req.query.before);
      requireValue(Number.isSafeInteger(before) && before > 0, 400, 'Invalid history cursor.');
      const versions = selectHistory.all(route, before);
      const next = versions.length > 50 ? versions[49].revision : null;
      return { versions: versions.slice(0, 50), next };
    });
    app.post('/api/owner/wallets/:asset/:network', {
      preHandler: csrf,
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    }, async req => {
      const route = req.params.asset + '/' + req.params.network;
      const { revision, requestId, identifier, status, fee, minimum, maximum, demoDeposit, demoWithdrawal, reason, code } = req.body ?? {};
      return transaction(db, () => {
        const actor = requireOwner(req);
        const wallet = lookupWallet.get(route);
        requireValue(wallet, 404, 'Unknown network route.');
        requireValue(Number.isSafeInteger(revision) && revision >= 0 && typeof requestId === 'string'
          && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(requestId)
          && ['enabled', 'disabled', 'archived'].includes(status)
          && typeof demoDeposit === 'boolean' && typeof demoWithdrawal === 'boolean'
          && [fee, minimum, maximum].every(value => Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000)
          && maximum >= minimum && typeof reason === 'string' && isText(reason.trim(), 1, 240)
          && typeof code === 'string' && codePattern.test(code), 400, 'Check the identifier, limits, reason and authenticator code.');
        requireValue(identifier === null || (typeof identifier === 'string' && identifierPattern.test(identifier)),
          400, 'Use DEMO_ followed by 1–64 uppercase letters, digits, underscores or hyphens. Start with a letter or digit.');
        const settings = [identifier, status, fee, minimum, maximum];
        const flags = [Number(demoDeposit), Number(demoWithdrawal)];
        const values = [...settings, ...flags];
        const requestData = [route, revision, ...settings, reason.trim()];
        // Keep pre-migration request hashes valid when both demo flags are off.
        if (demoDeposit || demoWithdrawal) requestData.push(...flags);
        const requestHash = digest(JSON.stringify(requestData));
        const previous = lookupRequest.get(requestId);
        if (previous) {
          requireValue(same(previous.request_hash, requestHash), 409, 'This save ID was already used for different settings.');
          return { revision: previous.revision, duplicate: true };
        }
        requireValue(wallet.revision === revision, 409, 'This route changed elsewhere. Select Refresh route and keep edits, then review before saving.');
        requireValue(identifier !== null || (status !== 'enabled' && wallet.identifier === null),
          400, 'Keep the existing demo identifier or enter a replacement. Enabled routes require an identifier.');
        const actions = [];
        if (identifier !== wallet.identifier) actions.push(wallet.identifier === null ? 'add' : 'replace');
        if (status !== wallet.status) actions.push(status);
        if (fee !== wallet.fee || minimum !== wallet.minimum || maximum !== wallet.maximum ||
            flags[0] !== wallet.demoDeposit || flags[1] !== wallet.demoWithdrawal) actions.push('settings');
        requireValue(actions.length > 0, 400, 'Change at least one setting before saving.');
        verifyCode(actor, code);
        const next = revision + 1;
        updateWallet.run(next, ...values, route);
        addHistory.run(route, next, requestId, requestHash, actor.username, new Date().toISOString(), reason.trim(), ...values, actions.join(','));
        return { revision: next, duplicate: false };
      });
    });
  });
  return app;
}
