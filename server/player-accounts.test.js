import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Secret, TOTP } from 'otpauth';
import { hashPassword, secretBox } from './auth.js';
import { buildApp } from './app.js';
import { finishDue, playAction } from './game-rules.js';

const startTime = 1_800_000_000_000;
const origin = 'https://casino.test';

test('player accounts, code caps, game spending and virtual decisions are isolated and durable', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: startTime });
  const directory = await mkdtemp(join(tmpdir(), 'casino-player-'));
  const config = { origin, filename: join(directory, 'db.sqlite'), key: randomBytes(32), bootstrap: randomBytes(32).toString('hex') };
  let app = buildApp(config);
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  let ip = 1;
  function client(scope, original = {}) {
    const cookies = { ...original };
    let csrf;
    const remoteAddress = '192.0.2.' + ip++;
    const request = async (path, payload, overrides = {}) => {
      const write = payload !== undefined;
      const reply = await app.inject({ method: write ? 'POST' : 'GET', url: '/api/' + scope + '/' + path,
        cookies, payload, remoteAddress, headers: write ? {
          origin, 'content-type': 'application/json', 'x-csrf-token': csrf, ...overrides,
        } : overrides });
      for (const cookie of reply.cookies) cookies[cookie.name] = cookie.value;
      return { status: reply.statusCode, body: reply.json() };
    };
    return {
      request, cookies, async session() {
        const reply = await request('session');
        csrf = reply.body.csrf;
        return reply.body;
      },
    };
  }

  const owner = client('owner');
  await owner.session();
  const enrollment = await owner.request('setup/start', { bootstrap: config.bootstrap });
  const otp = new TOTP({ secret: Secret.fromBase32(enrollment.body.secret) });
  const code = () => otp.generate();
  const password = randomBytes(24).toString('hex');
  assert.equal((await owner.request('setup/finish', {
    bootstrap: config.bootstrap, username: 'owner', password, enrollment: enrollment.body.enrollment, code: code(),
  })).status, 200);
  await owner.session();

  t.mock.timers.tick(30_000);
  const createCode = () => ({ code: 'DEMO_FIRST', amount: 123, expiry: Date.now() + 90 * 60_000, cap: 1, mfa: code() });
  assert.equal((await owner.request('signup-codes', createCode(), { origin: 'https://elsewhere.test' })).status, 403);
  assert.equal((await owner.request('signup-codes', createCode())).status, 200);

  const one = client('player');
  const two = client('player');
  await Promise.all([one.session(), two.session()]);
  const signup = (username, bonusCode = '') => ({ username, password, bonusCode, requestId: randomUUID() });
  const signupOne = signup('player-one', 'DEMO_FIRST');
  const signupTwo = signup('player-two', 'DEMO_FIRST');
  const redemptions = await Promise.all([one.request('register', signupOne), two.request('register', signupTwo)]);
  assert.deepEqual(redemptions.map(result => result.status).sort(), [200, 409]);
  const firstWon = redemptions[0].status === 200;
  const winner = firstWon ? one : two;
  const other = firstWon ? two : one;
  const wonSignup = firstWon ? signupOne : signupTwo;
  const lostSignup = firstWon ? signupTwo : signupOne;
  assert.equal((await other.session()).player, null);
  assert.equal((await other.request('register', { ...lostSignup, bonusCode: 'UNKNOWN' })).status, 400);
  const otherTab = client('player');
  await otherTab.session();
  const plain = { ...lostSignup, bonusCode: '' };
  const duplicateSignups = await Promise.all([other.request('register', plain), otherTab.request('register', plain)]);
  assert.deepEqual(duplicateSignups.map(result => result.status), [200, 200]);
  assert.equal((await other.session()).player.balance, 25000);
  assert.equal((await winner.session()).player.balance, 25123);
  assert.equal((await winner.request('register', wonSignup)).status, 200);
  assert.equal((await winner.session()).player.balance, 25123);

  const playerInOwner = client('owner', winner.cookies);
  await playerInOwner.session();
  assert.equal((await playerInOwner.request('withdrawal-requests')).status, 401);
  assert.equal((await playerInOwner.request('signup-codes', createCode())).status, 401);
  const ownerInPlayer = client('player', owner.cookies);
  assert.equal((await ownerInPlayer.request('requests')).status, 401);

  t.mock.timers.tick(30_000);
  const wallet = (fee, revision, mfa = code()) => ({
    revision, requestId: randomUUID(), identifier: 'DEMO_BSC_ACCOUNT', status: 'enabled', fee, minimum: 1,
    maximum: 40000, demoDeposit: false, demoWithdrawal: true, reason: 'Enable virtual requests', code: mfa,
  });
  assert.equal((await owner.request('wallets/USDT/bsc', wallet(3, 0))).status, 200);
  const reserve = (amount, revision = 1) => ({ route: 'USDT/bsc', amount, revision, requestId: randomUUID() });
  assert.equal((await winner.request('requests', reserve(100), { 'x-csrf-token': '0'.repeat(64) })).status, 403);
  assert.equal((await winner.request('requests', { ...reserve(10), route: 'USDT/ethereum', revision: 0 })).status, 409);

  const a = reserve(15000);
  const b = { action: 'start', requestId: randomUUID(), stake: 15000, mines: 3 };
  const spent = await Promise.all([winner.request('requests', a), winner.request('games/mines', b)]);
  assert.deepEqual(spent.map(item => item.status).sort(), [200, 409]);
  let first = spent[0];
  if (first.status !== 200) {
    const { round } = spent[1].body;
    assert.equal((await winner.request('games/mines', { action: 'leave', requestId: randomUUID(), roundId: round.id, revision: round.revision })).status, 200);
    first = await winner.request('requests', { ...a, amount: 100 });
  }
  assert.equal(first.status, 200);
  const pending = first.body.request;
  const balanceReserved = first.body.balance;
  assert.equal((await winner.request('requests', { ...a, amount: pending.amount })).body.request.id, pending.id);
  assert.equal((await winner.session()).player.balance, balanceReserved);
  assert.deepEqual((await other.request('requests')).body.requests, []);

  t.mock.timers.tick(30_000);
  assert.equal((await owner.request('wallets/USDT/bsc', wallet(7, 1))).status, 200);
  const snapshot = (await winner.request('requests')).body.requests[0];
  assert.deepEqual([snapshot.revision, snapshot.fee, snapshot.total], [1, 3, pending.amount + 3]);
  assert.equal((await winner.request('requests', reserve(20))).status, 409);

  const path = 'withdrawal-requests/' + pending.id;
  assert.equal((await owner.request(path, { status: 'rejected', reason: 'No replay', mfa: code() })).status, 403);
  t.mock.timers.tick(30_000);
  const approval = { status: 'approved', reason: 'Demo approval', mfa: code() };
  const rejection = { status: 'rejected', reason: 'Demo rejection', mfa: code() };
  const decisions = await Promise.all([owner.request(path, approval), owner.request(path, rejection)]);
  assert.deepEqual(decisions.map(result => result.status).sort(), [200, 409]);
  const winning = decisions[0].status === 200 ? approval : rejection;
  assert.equal((await owner.request(path, winning)).status, 200);
  const expected = balanceReserved + (winning.status === 'rejected' ? pending.total : 0);
  assert.equal((await winner.session()).player.balance, expected);

  const next = await winner.request('requests', reserve(40, 2));
  assert.equal(next.status, 200);
  t.mock.timers.tick(30_000);
  const decision = winning.status === 'rejected' ? { ...approval, mfa: code() } : { ...rejection, mfa: code() };
  assert.equal((await owner.request('withdrawal-requests/' + next.body.request.id, decision)).status, 200);
  const afterRequests = next.body.balance + (decision.status === 'rejected' ? 47 : 0);
  assert.equal((await winner.session()).player.balance, afterRequests);

  t.mock.timers.tick(30_000);
  assert.equal((await owner.request('signup-codes/DEMO_FIRST/disable', { mfa: code() })).status, 200);
  const freshPlayer = client('player');
  await freshPlayer.session();
  const freshSignup = signup('no-partial-account', 'DEMO_FIRST');
  assert.equal((await freshPlayer.request('register', freshSignup)).status, 400);
  assert.equal((await freshPlayer.session()).player, null);
  assert.equal((await freshPlayer.request('register', { ...freshSignup, bonusCode: '' })).status, 200);
  await freshPlayer.session();
  t.mock.timers.tick(30_000);
  assert.equal((await owner.request('signup-codes', {
    ...createCode(), code: 'EXPIRES', expiry: Date.now() + 1000,
  })).status, 200);
  t.mock.timers.tick(2000);
  const expired = client('player');
  await expired.session();
  const expiredResult = await expired.request('register', signup('expired-fixture', 'EXPIRES'));
  assert.equal(expiredResult.status, 400);
  assert.match(expiredResult.body.error, /expired/);
  assert.equal((await expired.session()).player, null);

  const options = {
    dice: { target: 50, over: true }, roulette: { spot: 'RED' }, blackjack: {}, baccarat: { side: 'PLAYER', pair: 'NONE' },
    plinko: { rows: 8, risk: 'LOW' }, keno: { numbers: [1, 2, 3] }, wheel: { count: 20, risk: 'MEDIUM' },
    mines: { mines: 2 }, crash: { autoTarget: 1.01 },
  };
  for (const [game, input] of Object.entries(options)) {
    const path = 'games/' + game;
    const start = { action: 'start', stake: 20, requestId: randomUUID(), ...input };
    const before = (await freshPlayer.session()).player.balance;
    const rejected = await freshPlayer.request(path, { ...start, payout: 500 });
    assert.equal(rejected.status, 400);
    const opened = await freshPlayer.request(path, start);
    assert.equal(opened.status, 200, game);
    const { round } = opened.body;
    assert.equal((await freshPlayer.request(path, start)).body.round.id, round.id);
    if (round.status === 'active') {
      assert.ok(!Object.hasOwn(round.view, 'deck') && !Object.hasOwn(round.view, 'point') && !Object.hasOwn(round.view, 'board'));
      const command = { action: game === 'blackjack' ? 'stand' : 'leave', requestId: randomUUID(), roundId: round.id, revision: round.revision };
      assert.equal((await other.request(path, command)).status, 404);
      const done = await freshPlayer.request(path, command);
      assert.equal(done.body.round.status, 'settled');
      assert.equal(done.body.balance, +(before - done.body.round.stake + done.body.round.payout).toFixed(2));
    } else {
      assert.equal(opened.body.balance, +(before - round.stake + round.payout).toFixed(2));
    }
  }

  const beforeRestart = (await freshPlayer.session()).player.balance;
  const oldCookie = { ...freshPlayer.cookies };
  const signOut = await freshPlayer.request('logout', {});
  assert.equal(signOut.status, 200);
  assert.equal((await client('player', oldCookie).request('requests')).status, 401);
  await app.close();
  app = buildApp(config);
  const newDevice = client('player');
  await newDevice.session();
  assert.equal((await newDevice.request('login', { username: 'no-partial-account', password })).status, 200);
  assert.equal((await newDevice.session()).player.balance, beforeRestart);
  assert.equal((await winner.session()).player.balance, afterRequests);
  assert.equal((await winner.request('requests')).body.requests.length, 2);
  const db = new DatabaseSync(config.filename, { readOnly: true });
  try {
    assert.equal(db.prepare('SELECT count(*) AS n FROM signup_redemptions').get().n, 1);
    assert.equal(db.prepare("SELECT count(*) AS n FROM player_movements WHERE kind = 'starting_grant'").get().n, 3);
    assert.equal(db.prepare('SELECT count(*) AS n FROM withdrawal_decisions').get().n, 2);
    assert.deepEqual(db.prepare(`SELECT players.id FROM players LEFT JOIN player_movements m ON m.player_id = players.id
      GROUP BY players.id HAVING players.balance <> sum(m.delta)`).all(), []);
  } finally { db.close(); }
});

test('Crash timing uses persisted server inputs and handles manual, automatic, and expiry', () => {
  const row = { game: 'crash', stake: 10000, created_at: 0, expires_at: 10000 };
  assert.equal(playAction(row, { point: 2, target: null }, { action: 'cashout' }, 3000).payout, 12500);
  assert.equal(finishDue(row, { point: 2, target: 1.05 }, 2000).payout, 10500);
  assert.equal(finishDue(row, { point: 2, target: 2 }, 20000).payout, 0);
});

test('stage 2 upgrades a schema-2 owner and wallet database without changing existing rows', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'casino-upgrade-v2-'));
  const filename = join(dir, 'db.sqlite');
  const key = randomBytes(32);
  const secret = new Secret();
  const password = randomBytes(24).toString('hex');
  const db = new DatabaseSync(filename);
  for (const migration of ['001-owner.sql', '002-wallet-policy.sql']) {
    db.exec(await readFile(new URL('./migrations/' + migration, import.meta.url), 'utf8'));
  }
  db.exec('PRAGMA user_version = 2');
  db.prepare('INSERT INTO owner VALUES (1, ?, ?, ?, ?)').run('retained-owner',
    await hashPassword(password), secretBox(key).seal(secret.base32), -1);
  db.exec(`UPDATE wallet_routes SET revision = 1, identifier = 'DEMO_PRIOR_OWNER' WHERE route = 'USDT/bsc';
    INSERT INTO wallet_history (route, revision, request_id, request_hash, actor, changed_at, reason, identifier, status,
      fee, minimum, maximum, demoDeposit, demoWithdrawal, action)
    VALUES ('USDT/bsc', 1, 'migration-fixture', 'hash', 'retained-owner', '2026-11-10', 'Prior accepted revision',
      'DEMO_PRIOR_OWNER', 'enabled', 0, 0, 0, 0, 0, 'replace');`);
  const ownerBefore = db.prepare('SELECT * FROM owner').get();
  const historyBefore = db.prepare('SELECT * FROM wallet_history ORDER BY rowid').all();
  db.close();
  const app = buildApp({ origin, filename, key });
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });
  const migrated = new DatabaseSync(filename, { readOnly: true });
  try {
    assert.equal(migrated.prepare('PRAGMA user_version').get().user_version, 3);
    assert.deepEqual(migrated.prepare('SELECT * FROM owner').get(), ownerBefore);
    assert.deepEqual(migrated.prepare('SELECT * FROM wallet_history ORDER BY rowid').all(), historyBefore);
    assert.equal(migrated.prepare('SELECT count(*) AS n FROM players').get().n, 0);
  } finally { migrated.close(); }
  const publicWallets = await app.inject('/api/wallets');
  assert.deepEqual(publicWallets.json().routes.map(row => row.identifier), ['DEMO_USDT_ETH', 'DEMO_PRIOR_OWNER']);
});
