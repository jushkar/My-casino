import assert from 'node:assert/strict';
import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { digest, secretBox } from './auth.js';
import { Secret, TOTP } from 'otpauth';
import { buildApp } from './app.js';

test('setup, authorization, independent route versions, idempotency and restart', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'casino-test-'));
  const origin = 'https://casino.test';
  const options = {
    origin,
    filename: join(dir, 'casino.sqlite'),
    key: randomBytes(32),
    bootstrap: randomBytes(32).toString('hex'),
  };
  let app = buildApp(options);
  let peer, db;
  t.after(async () => {
    await app.close();
    await peer?.close();
    db?.close();
    await rm(dir, { recursive: true, force: true });
  });
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });

  function client(getApp = () => app, cookies = {}) {
    let csrf;
    async function request(method, url, payload, headers = {}) {
      const reply = await getApp().inject({
        method, url, cookies, payload,
        headers: method === 'POST' ? { origin, 'content-type': 'application/json', 'x-csrf-token': csrf, ...headers } : headers,
        remoteAddress: '192.0.2.1',
      });
      for (const cookie of reply.cookies) cookies[cookie.name] = cookie.value;
      return reply;
    }
    return {
      cookies,
      get: url => request('GET', url),
      post: (url, payload, headers) => request('POST', url, payload, headers),
      async session() {
        const reply = await request('GET', '/api/owner/session');
        csrf = reply.json().csrf;
        return reply.json();
      },
    };
  }

  const owner = client();
  const visitor = client();
  const start = '/api/owner/setup/start';
  const path = '/api/owner/wallets/';
  assert.equal((await owner.session()).setupAvailable, true);
  assert.equal((await visitor.get('/api/owner/wallets/USDT/bsc/history')).statusCode, 401);
  assert.equal((await owner.post(start, { bootstrap: 'wrong bootstrap' })).statusCode, 403);
  const { secret, enrollment } = (await owner.post(start, { bootstrap: options.bootstrap })).json();
  const totp = new TOTP({ secret: Secret.fromBase32(secret) });
  const username = 'demo-owner';
  const password = randomBytes(24).toString('hex');
  const setupPayload = { username, password, bootstrap: options.bootstrap, enrollment, code: totp.generate() };
  const acceptableCodes = [-30_000, 0, 30_000].map(offset => totp.generate({ timestamp: Date.now() + offset }));
  const invalidCode = ['000000', '000001', '000002', '000003'].find(code => !acceptableCodes.includes(code));
  assert.equal((await owner.post('/api/owner/setup/finish', { ...setupPayload, code: invalidCode })).statusCode, 403);
  assert.equal((await owner.post('/api/owner/setup/finish', setupPayload, { origin: 'https://invalid.test' })).statusCode, 403);
  const created = await owner.post('/api/owner/setup/finish', setupPayload);
  assert.equal(created.statusCode, 200);
  assert.ok(created.headers['set-cookie'].includes('HttpOnly; Secure; SameSite=Strict'));
  assert.match(created.headers['set-cookie'], /^__Host-casino-owner=.*; Max-Age=28800; Path=\//);
  const securityDb = new DatabaseSync(options.filename, { readOnly: true });
  try {
    const stored = securityDb.prepare('SELECT password_hash, totp_secret FROM owner').get();
    assert.match(stored.password_hash, /^v2:[a-f0-9]{32}:[a-f0-9]{128}$/);
    assert.ok(!stored.password_hash.includes(password));
    assert.notEqual(stored.totp_secret, secret);
    assert.equal(secretBox(options.key).open(stored.totp_secret), secret);
    const session = securityDb.prepare('SELECT token_hash FROM sessions').get();
    assert.equal(session.token_hash, digest(owner.cookies['__Host-casino-owner']));
  } finally {
    securityDb.close();
  }
  await owner.session();
  assert.equal((await owner.post(start, { bootstrap: options.bootstrap })).statusCode, 409);
  await visitor.session();
  assert.equal((await visitor.post('/api/owner/logout', {})).statusCode, 401);
  assert.equal((await visitor.get('/api/owner/wallets')).statusCode, 401);
  assert.deepEqual((await owner.get('/api/owner/wallets')).json().routes.map(row => row.route), [
    'BTC/bitcoin', 'ETH/ethereum', 'USDT/ethereum', 'USDT/bsc', 'BNB/bsc', 'SOL/solana', 'GRAM/ton',
  ]);

  const edit = (identifier, revision = 0) => ({
    identifier, revision, status: 'enabled', fee: 2, minimum: 10, maximum: 50,
    demoDeposit: false, demoWithdrawal: false, reason: 'Test demo configuration', code: totp.generate(), requestId: randomUUID(),
  });
  const bsc = path + 'USDT/bsc';
  assert.equal((await visitor.post(bsc, edit('DEMO_BSC'))).statusCode, 401);
  assert.equal((await owner.post(bsc, edit('DEMO_BSC'), { origin: 'https://invalid.test' })).statusCode, 403);
  assert.equal((await owner.post(bsc, edit('DEMO_BSC'), { 'x-csrf-token': '0'.repeat(64) })).statusCode, 403);
  assert.equal((await owner.post(bsc, edit('DEMO_BSC'))).statusCode, 403, 'enrollment code cannot be reused');
  t.mock.timers.tick(30_000);
  assert.equal((await owner.post(bsc, edit('payable-looking-address'))).statusCode, 400);
  assert.equal((await owner.post(bsc, { ...edit('DEMO_BSC'), maximum: 1 })).statusCode, 400);
  assert.equal((await owner.post(bsc, { ...edit('DEMO_BSC'), demoDeposit: 'true' })).statusCode, 400);
  t.mock.timers.tick(30_000);
  const change = { ...edit('DEMO_BSC_NEW'), demoDeposit: true, demoWithdrawal: true };
  const initial = (await visitor.get('/api/wallets')).json().routes;
  assert.deepEqual(initial.map(row => [row.network, row.identifier]), [['ethereum', 'DEMO_USDT_ETH'], ['bsc', 'DEMO_USDT_BSC']]);
  const results = await Promise.all([owner.post(bsc, change), owner.post(bsc, change)]);
  assert.deepEqual(results.map(reply => reply.json().duplicate).sort(), [false, true]);
  assert.equal((await owner.post(bsc, { ...change, identifier: 'DEMO_DIFFERENT' })).statusCode, 409);
  assert.equal((await owner.post(bsc, edit('DEMO_STALE'))).statusCode, 409);
  assert.deepEqual((await visitor.get('/api/wallets')).json().routes.map(row => row.identifier), ['DEMO_USDT_ETH', 'DEMO_BSC_NEW']);

  t.mock.timers.tick(30_000);
  assert.equal((await owner.post(bsc, { ...edit('DEMO_BSC_NEW', 1), status: 'disabled' })).statusCode, 200);
  assert.deepEqual((await visitor.get('/api/wallets')).json().routes.map(row => row.identifier), ['DEMO_USDT_ETH']);
  t.mock.timers.tick(30_000);
  assert.equal((await owner.post(bsc, { ...edit('DEMO_BSC_NEW', 2), status: 'archived' })).statusCode, 200);
  assert.deepEqual((await visitor.get('/api/wallets')).json().routes.map(row => row.identifier), ['DEMO_USDT_ETH']);
  t.mock.timers.tick(30_000);
  assert.equal((await owner.post(bsc, edit('DEMO_BSC_REPLACED', 3))).statusCode, 200);

  // A retry of a fees-only edit can arrive after an identifier was added to that route.
  const btc = path + 'BTC/bitcoin';
  t.mock.timers.tick(30_000);
  const feeEdit = { ...edit(null), status: 'disabled' };
  assert.equal((await owner.post(btc, feeEdit)).statusCode, 200);
  t.mock.timers.tick(30_000);
  assert.equal((await owner.post(btc, { ...edit('DEMO_BTC', 1), status: 'disabled' })).statusCode, 200);
  assert.deepEqual((await owner.post(btc, feeEdit)).json(), { revision: 1, duplicate: true });

  peer = buildApp(options);
  const secondTab = client(() => peer, { ...owner.cookies });
  await secondTab.session();
  const sol = path + 'SOL/solana';
  t.mock.timers.tick(30_000);
  const concurrent = await Promise.all([
    owner.post(sol, edit('DEMO_SOL_ONE')),
    secondTab.post(sol, edit('DEMO_SOL_TWO')),
  ]);
  assert.deepEqual(concurrent.map(reply => reply.statusCode).sort(), [200, 409]);
  assert.equal((await owner.get(sol + '/history')).json().versions.length, 1);

  db = new DatabaseSync(options.filename);
  await t.test('write and audit failure roll back the current route and MFA step together', async () => {
    const ton = path + 'GRAM/ton';
    const original = (await owner.get('/api/owner/wallets')).json().routes.find(row => row.route === 'GRAM/ton');
    db.exec(`CREATE TRIGGER test_fail_history BEFORE INSERT ON wallet_history
      WHEN NEW.route = 'GRAM/ton' BEGIN SELECT RAISE(ABORT, 'Test failure'); END;`);
    t.mock.timers.tick(30_000);
    const failedEdit = edit('DEMO_GRAM');
    const failed = await owner.post(ton, failedEdit);
    assert.equal(failed.statusCode, 500);
    assert.equal(failed.json().error, 'Service unavailable');
    assert.deepEqual((await owner.get('/api/owner/wallets')).json().routes.find(row => row.route === 'GRAM/ton'), original);
    assert.deepEqual((await owner.get(ton + '/history')).json().versions, []);
    db.exec('DROP TRIGGER test_fail_history');
    assert.equal((await owner.post(ton, failedEdit)).statusCode, 200);
    assert.throws(() => db.exec("UPDATE wallet_history SET reason = 'changed' WHERE route = 'GRAM/ton'"), /immutable/);
    assert.throws(() => db.exec("DELETE FROM wallet_history WHERE route = 'GRAM/ton'"), /immutable/);
  });

  await app.close();
  app = buildApp(options);
  assert.equal((await owner.session()).username, username);
  const persisted = (await visitor.get('/api/wallets')).json().routes.filter(row => row.asset === 'USDT');
  assert.deepEqual(persisted.map(row => [row.network, row.identifier]), [['ethereum', 'DEMO_USDT_ETH'], ['bsc', 'DEMO_BSC_REPLACED']]);
  const { versions } = (await owner.get(bsc + '/history')).json();
  assert.deepEqual(versions.map(item => [item.revision, item.status]), [[4, 'enabled'], [3, 'archived'], [2, 'disabled'], [1, 'enabled'], [0, 'enabled']]);
  assert.deepEqual(versions.map(item => item.action), ['replace,enabled', 'archived', 'disabled,settings', 'replace,settings', 'seed']);
  assert.equal(versions[0].identifier, 'DEMO_BSC_REPLACED');
  assert.equal(versions[0].previousIdentifier, 'DEMO_BSC_NEW');
  assert.equal(versions[3].previousIdentifier, 'DEMO_USDT_BSC');
  assert.equal(versions[3].identifier, 'DEMO_BSC_NEW');
  assert.equal(versions[3].demoDeposit, 1);
  assert.equal(versions[3].demoWithdrawal, 1);
  assert.ok(versions.slice(0, -1).every(item => item.actor === username && item.reason && item.changed_at));

  const liveCookie = { ...owner.cookies };
  assert.equal((await owner.post('/api/owner/logout', {}, { origin: 'https://invalid.test' })).statusCode, 403);
  assert.equal((await owner.post('/api/owner/logout', {}, { 'x-csrf-token': '0'.repeat(64) })).statusCode, 403);
  assert.equal((await owner.post('/api/owner/logout', {})).statusCode, 200);
  assert.equal((await client(() => app, liveCookie).get(path + 'USDT/bsc/history')).statusCode, 401);
  assert.equal((await owner.get(path + 'USDT/bsc/history')).statusCode, 401);
  await owner.session();
  const signIn = { username, password, code: totp.generate() };
  assert.equal((await owner.post('/api/owner/login', signIn)).statusCode, 403, 'last accepted code is still consumed after restart');
  t.mock.timers.tick(30_000);
  assert.equal((await owner.post('/api/owner/login', { ...signIn, code: totp.generate() })).statusCode, 200);
  assert.equal((await owner.session()).username, username);
  const halfHour = 30 * 60_000;
  for (let minute = 29; minute < 480; minute += 29) {
    t.mock.timers.tick(29 * 60_000);
    assert.equal((await owner.get('/api/owner/wallets')).statusCode, 200);
  }
  t.mock.timers.tick((480 % 29) * 60_000);
  assert.equal((await owner.get('/api/owner/wallets')).statusCode, 401, 'active access cannot extend the absolute deadline');
  await owner.session();
  assert.equal((await owner.post('/api/owner/login', { ...signIn, code: totp.generate() })).statusCode, 200);
  t.mock.timers.tick(halfHour - 1000);
  assert.equal((await owner.get('/api/owner/wallets')).statusCode, 200, 'activity renews the idle deadline');
  t.mock.timers.tick(halfHour);
  assert.equal((await owner.get('/api/owner/wallets')).statusCode, 401, 'idle expiry is enforced at 30 minutes');
  await owner.session();
  for (let count = 0; count < 5; count++) {
    assert.equal((await owner.post(start, { bootstrap: options.bootstrap })).statusCode, 409);
  }
  assert.equal((await owner.post(start, { bootstrap: options.bootstrap })).statusCode, 429);
  // The preceding minute has elapsed. Verify the sign-in limiter itself.
  const wrongPassword = randomBytes(24).toString('hex');
  const wrongSignIn = { username, password: wrongPassword, code: totp.generate() };
  for (let attempt = 0; attempt < 5; attempt++) {
    const denied = await owner.post('/api/owner/login', wrongSignIn);
    assert.equal(denied.statusCode, 401);
    assert.equal(denied.json().error, 'Invalid sign-in details.');
  }
  assert.equal((await owner.post('/api/owner/login', wrongSignIn)).statusCode, 429);
});

test('migration preserves legacy identifiers, actions and owner login', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'casino-migration-'));
  const filename = join(dir, 'casino.sqlite');
  const key = randomBytes(32);
  const password = randomBytes(24).toString('hex');
  const salt = randomBytes(16).toString('hex');
  const secret = new Secret();
  const db = new DatabaseSync(filename);
  db.exec(await readFile(new URL('./migrations/001-owner.sql', import.meta.url), 'utf8'));
  db.exec('PRAGMA user_version = 1');
  db.prepare('INSERT INTO owner VALUES (1, ?, ?, ?, ?)').run(
    'old-owner', salt + ':' + scryptSync(password, salt, 64).toString('hex'), secretBox(key).seal(secret.base32), -1,
  );
  db.exec(`UPDATE wallet_routes SET revision = 1, identifier = 'DEMO_LEGACY_BSC' WHERE route = 'USDT/bsc';
    INSERT INTO wallet_history VALUES ('USDT/bsc', 1, 'legacy-request', 'hash', 'old-owner',
      '2026-11-01T00:00:00Z', 'Original replacement', 'DEMO_LEGACY_BSC', 'enabled', 0, 0, 0);`);
  const oldToken = randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions VALUES (?, 1, ?)').run(digest(oldToken), Date.now() + 7 * 60 * 60_000);
  db.close();

  const origin = 'http://localhost:3001';
  const app = buildApp({ filename, origin, key });
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });
  const session = await app.inject({ url: '/api/owner/session', cookies: { 'casino-owner': oldToken } });
  assert.equal(session.json().username, null, 'legacy session cannot regain idle time');
  const signIn = await app.inject({
    method: 'POST', url: '/api/owner/login',
    headers: { origin, 'x-csrf-token': session.json().csrf },
    cookies: { 'casino-csrf': session.cookies[0].value, 'casino-owner': oldToken },
    payload: { username: 'old-owner', password, code: new TOTP({ secret }).generate() },
  });
  assert.equal(signIn.statusCode, 200);
  assert.ok(!signIn.headers['set-cookie'].includes('; Secure'));
  const history = await app.inject({
    url: '/api/owner/wallets/USDT/bsc/history', cookies: { 'casino-owner': signIn.cookies[0].value },
  });
  assert.deepEqual(history.json().versions.map(row => [row.action, row.identifier, row.demoDeposit]), [
    ['replace', 'DEMO_LEGACY_BSC', 0], ['seed', 'DEMO_USDT_BSC', 0],
  ]);
  const migrated = new DatabaseSync(filename, { readOnly: true });
  try {
    assert.match(migrated.prepare('SELECT password_hash FROM owner').get().password_hash, /^v2:/);
  } finally {
    migrated.close();
  }
});
