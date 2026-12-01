import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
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
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });

  function client() {
    const cookies = {};
    let csrf;
    async function request(method, url, payload, headers = {}) {
      const reply = await app.inject({
        method, url, cookies, payload,
        headers: method === 'POST' ? { origin, 'content-type': 'application/json', 'x-csrf-token': csrf, ...headers } : headers,
        remoteAddress: '192.0.2.1',
      });
      for (const cookie of reply.cookies) cookies[cookie.name] = cookie.value;
      return reply;
    }
    return {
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
  const { secret, enrollment } = (await owner.post(start, { bootstrap: options.bootstrap })).json();
  const totp = new TOTP({ secret: Secret.fromBase32(secret) });
  const username = 'demo-owner';
  const password = randomBytes(24).toString('hex');
  const created = await owner.post('/api/owner/setup/finish', {
    username, password, bootstrap: options.bootstrap, enrollment, code: totp.generate(),
  });
  assert.equal(created.statusCode, 200);
  assert.ok(created.headers['set-cookie'].includes('HttpOnly; Secure; SameSite=Strict'));
  await owner.session();
  assert.equal((await owner.post(start, { bootstrap: options.bootstrap })).statusCode, 409);
  await visitor.session();
  assert.equal((await visitor.get('/api/owner/wallets')).statusCode, 401);
  assert.deepEqual((await owner.get('/api/owner/wallets')).json().routes.map(row => row.route), [
    'BTC/bitcoin', 'ETH/ethereum', 'USDT/ethereum', 'USDT/bsc', 'BNB/bsc', 'SOL/solana', 'GRAM/ton',
  ]);

  const edit = (identifier, revision = 0) => ({
    identifier, revision, status: 'enabled', fee: 2, minimum: 10, maximum: 50,
    reason: 'Test demo configuration', code: totp.generate(), requestId: randomUUID(),
  });
  const eth = path + 'USDT/ethereum';
  const bsc = path + 'USDT/bsc';
  assert.equal((await visitor.post(bsc, edit('DEMO_BSC'))).statusCode, 401);
  assert.equal((await owner.post(bsc, edit('DEMO_BSC'), { origin: 'https://invalid.test' })).statusCode, 403);
  assert.equal((await owner.post(bsc, edit('DEMO_BSC'), { 'x-csrf-token': '0'.repeat(64) })).statusCode, 403);
  assert.equal((await owner.post(bsc, edit('DEMO_BSC'))).statusCode, 403, 'enrollment code cannot be reused');
  t.mock.timers.tick(30_000);
  assert.equal((await owner.post(bsc, edit('payable-looking-address'))).statusCode, 400);
  assert.equal((await owner.post(eth, edit('DEMO_ETH'))).statusCode, 200);
  t.mock.timers.tick(30_000);
  const change = edit('DEMO_BSC');
  const results = await Promise.all([owner.post(bsc, change), owner.post(bsc, change)]);
  assert.deepEqual(results.map(reply => reply.json().duplicate).sort(), [false, true]);
  assert.equal((await owner.post(bsc, { ...change, identifier: 'DEMO_DIFFERENT' })).statusCode, 409);
  assert.equal((await owner.post(bsc, edit('DEMO_STALE'))).statusCode, 409);
  assert.deepEqual((await visitor.get('/api/wallets')).json().routes.map(row => row.identifier), ['DEMO_ETH', 'DEMO_BSC']);

  t.mock.timers.tick(30_000);
  assert.equal((await owner.post(bsc, { ...edit('DEMO_BSC', 1), status: 'disabled' })).statusCode, 200);
  assert.deepEqual((await visitor.get('/api/wallets')).json().routes.map(row => row.identifier), ['DEMO_ETH']);
  t.mock.timers.tick(30_000);
  assert.equal((await owner.post(bsc, { ...edit('DEMO_BSC', 2), status: 'archived' })).statusCode, 200);
  assert.deepEqual((await visitor.get('/api/wallets')).json().routes.map(row => row.identifier), ['DEMO_ETH']);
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

  await app.close();
  app = buildApp(options);
  assert.equal((await owner.session()).username, username);
  assert.deepEqual((await visitor.get('/api/wallets')).json().routes.map(row => row.identifier), ['DEMO_ETH', 'DEMO_BSC_REPLACED']);
  const { versions } = (await owner.get(bsc + '/history')).json();
  assert.deepEqual(versions.map(item => [item.revision, item.status]), [[4, 'enabled'], [3, 'archived'], [2, 'disabled'], [1, 'enabled'], [0, 'enabled']]);
  assert.ok(versions.slice(0, -1).every(item => item.actor === username && item.reason && item.changed_at));

  await owner.post('/api/owner/logout', {});
  assert.equal((await owner.get(path + 'USDT/bsc/history')).statusCode, 401);
  await owner.session();
  const signIn = { username, password, code: totp.generate() };
  assert.equal((await owner.post('/api/owner/login', signIn)).statusCode, 403, 'last accepted code is still consumed after restart');
  t.mock.timers.tick(30_000);
  assert.equal((await owner.post('/api/owner/login', { ...signIn, code: totp.generate() })).statusCode, 200);
  assert.equal((await owner.session()).username, username);
  t.mock.timers.tick(8 * 60 * 60 * 1000);
  assert.equal((await owner.get('/api/owner/wallets')).statusCode, 401);
  await owner.session();
  for (let count = 0; count < 5; count++) {
    assert.equal((await owner.post(start, { bootstrap: options.bootstrap })).statusCode, 409);
  }
  assert.equal((await owner.post(start, { bootstrap: options.bootstrap })).statusCode, 429);
});
