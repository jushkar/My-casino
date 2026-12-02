import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildApp } from '../../server/app.js';

test('built lobby, owner shell and nine direct routes are available with no funding routes or client secrets', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'casino-delivery-'));
  const key = randomBytes(32);
  const bootstrap = randomBytes(32).toString('hex');
  const app = buildApp({
    origin: 'http://localhost:3001', filename: join(dir, 'casino.sqlite'), key, bootstrap, dist: resolve('dist'),
  });
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });

  const lobby = await app.inject('/');
  const owner = await app.inject('/owner');
  assert.equal(lobby.statusCode, 200);
  assert.equal(owner.statusCode, 200);
  assert.match(owner.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.match(owner.headers['cache-control'], /no-store/);
  assert.match(lobby.body, /My Casino/);
  assert.match(owner.body, /demoDeposit/);
  assert.match(owner.body, /demoWithdrawal/);
  const session = (await app.inject('/api/owner/session')).json();
  assert.equal(session.username, null);
  assert.equal(session.setupAvailable, true);

  for (const game of ['crash', 'dice', 'mines', 'roulette', 'blackjack', 'baccarat', 'plinko', 'keno', 'wheel']) {
    const reply = await app.inject('/' + game);
    assert.equal(reply.statusCode, 302);
    assert.equal(reply.headers.location, '/#/' + game);
  }
  for (const path of ['admin', 'slots', 'teenpatti', 'matka', 'sportsbook', 'poker', 'live-casino', 'limbo',
    'hi-lo', 'tower', 'coinflip', 'andarbahar', 'deposit', 'withdraw', 'payments', 'api/deposit', 'api/withdraw', '.env']) {
    assert.equal((await app.inject('/' + path)).statusCode, 404, path);
  }
  const paths = [...lobby.body.matchAll(/(?:src|href)="\.\/(assets\/[^"]+)"/g)].map(match => '/' + match[1]);
  assert.ok(paths.some(path => path.endsWith('.js')));
  assert.ok(paths.some(path => path.endsWith('.css')));
  const responses = await Promise.all([...paths, '/favicon.svg', '/owner/panel.js', '/owner/demo.js', '/owner/panel.css'].map(path => app.inject(path)));
  assert.ok(responses.every(reply => reply.statusCode === 200));
  const sources = [lobby.body, owner.body, ...responses.map(reply => reply.body)];
  assert.ok(sources.every(text => !text.includes(bootstrap) && !text.includes(key.toString('hex'))));
  const bundle = responses[paths.findIndex(path => path.endsWith('.js'))].body;
  assert.match(bundle, /disabled:!0.{0,160}Deposit disabled/);
  assert.match(bundle, /Request virtual-credit withdrawal/);
  assert.doesNotMatch(bundle, /OWNER_ENCRYPTION_KEY|OWNER_BOOTSTRAP_SECRET|PhonePe|Paytm|IMPS/i, 'public bundle has no payment or owner configuration');
});
