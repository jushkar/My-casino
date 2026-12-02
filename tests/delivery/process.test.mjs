import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { Secret, TOTP } from 'otpauth';

const time = 1_800_000_000_000;

async function availablePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

test('owner versions, player balance, active round and reserved request survive an OS process restart', { timeout: 30_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'casino-process-'));
  const children = new Map();
  const bootstrap = randomBytes(32).toString('hex');
  const env = {
    ...process.env, NODE_OPTIONS: '', HOST: '127.0.0.1', OWNER_DATA_FILE: join(directory, 'casino.sqlite'),
    OWNER_ENCRYPTION_KEY: randomBytes(32).toString('hex'), OWNER_BOOTSTRAP_SECRET: bootstrap,
  };
  async function stop(child) {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await children.get(child);
    children.delete(child);
  }
  t.after(async () => {
    await Promise.all([...children.keys()].map(stop));
    await rm(directory, { recursive: true, force: true });
  });
  async function start(now) {
    const port = await availablePort();
    const origin = 'http://127.0.0.1:' + port;
    const clock = 'data:text/javascript,' + encodeURIComponent('Date.now = () => ' + now);
    const child = spawn(process.execPath, ['--import', clock, 'server/index.js'], {
      env: { ...env, APP_ORIGIN: origin, PORT: String(port) }, stdio: 'ignore',
    });
    children.set(child, once(child, 'exit').catch(() => {}));
    for (let attempt = 0; attempt < 100; attempt++) {
      assert.equal(child.exitCode, null, 'server exited during startup');
      if (await fetch(origin + '/api/wallets').then(response => response.ok, () => false)) return { origin, child };
      await delay(50);
    }
    assert.fail('server startup timed out');
  }
  function client(origin, cookies = new Map(), scope = 'owner') {
    let csrf;
    const request = async (path, payload) => {
      const headers = { Cookie: [...cookies].map(([key, value]) => key + '=' + value).join('; ') };
      if (payload) Object.assign(headers, { Origin: origin, 'Content-Type': 'application/json', 'X-CSRF-Token': csrf });
      const result = await fetch(origin + path, {
        method: payload ? 'POST' : 'GET', headers, body: payload ? JSON.stringify(payload) : undefined,
      });
      for (const cookie of result.headers.getSetCookie()) {
        const [name, value] = cookie.split(';', 1)[0].split('=');
        cookies.set(name, value);
      }
      return { status: result.status, body: await result.json() };
    };
    return {
      request, cookies,
      async session() {
        const { status, body } = await request('/api/' + scope + '/session');
        assert.equal(status, 200);
        csrf = body.csrf;
        return body;
      },
    };
  }
  const initial = await start(time);
  const owner = client(initial.origin);
  await owner.session();
  const enrollment = await owner.request('/api/owner/setup/start', { bootstrap });
  assert.equal(enrollment.status, 200);
  const totp = new TOTP({ secret: Secret.fromBase32(enrollment.body.secret) });
  const username = 'process-owner';
  const created = await owner.request('/api/owner/setup/finish', {
    bootstrap, username, password: randomBytes(24).toString('hex'), enrollment: enrollment.body.enrollment,
    code: totp.generate({ timestamp: time - 30_000 }),
  });
  assert.equal(created.status, 200);
  assert.equal((await owner.session()).username, username);

  const wallet = '/api/owner/wallets/USDT/bsc';
  const edit = (identifier, code) => ({
    identifier, revision: 0, requestId: randomUUID(), status: 'enabled', fee: 3, minimum: 2, maximum: 12,
    demoDeposit: true, demoWithdrawal: true, reason: 'Process restart fixture', code,
  });
  const change = edit('DEMO_PROCESS_BSC', totp.generate({ timestamp: time }));
  assert.equal((await owner.request(wallet, change)).status, 200);

  const player = client(initial.origin, new Map(), 'player');
  await player.session();
  const playerPassword = randomBytes(24).toString('hex');
  const registered = await player.request('/api/player/register', {
    username: 'process-player', password: playerPassword, requestId: randomUUID(),
  });
  assert.equal(registered.status, 200);
  await player.session();
  const requestPayload = { route: 'USDT/bsc', revision: 1, amount: 5, requestId: randomUUID() };
  const withdrawal = await player.request('/api/player/requests', requestPayload);
  assert.equal(withdrawal.status, 200);
  const gamePayload = { action: 'start', stake: 10, mines: 3, requestId: randomUUID() };
  const started = await player.request('/api/player/games/mines', gamePayload);
  assert.equal(started.status, 200);
  assert.equal(started.body.balance, 24982);
  await stop(initial.child);

  const first = await start(time + 30_000);
  const visitor = client(first.origin);
  assert.equal((await visitor.request(wallet + '/history')).status, 401);
  const publicRoutes = await visitor.request('/api/wallets');
  assert.deepEqual(publicRoutes.body.routes.map(row => [row.route, row.identifier]), [
    ['USDT/ethereum', 'DEMO_USDT_ETH'], ['USDT/bsc', 'DEMO_PROCESS_BSC'],
  ]);
  assert.ok(publicRoutes.body.routes.every(row => !('fee' in row) && !('demoDeposit' in row)));

  const playerAfter = client(first.origin, new Map(player.cookies), 'player');
  assert.deepEqual((await playerAfter.session()).player, { username: 'process-player', balance: 24982 });
  const ownRequests = (await playerAfter.request('/api/player/requests')).body.requests;
  assert.deepEqual(ownRequests.map(row => [row.id, row.status, row.total]), [[withdrawal.body.request.id, 'pending', 8]]);
  const stillActive = (await playerAfter.request('/api/player/games/mines')).body.round;
  assert.equal(stillActive.id, started.body.round.id);
  assert.equal(stillActive.status, 'active');
  assert.equal((await playerAfter.request('/api/player/games/mines', gamePayload)).body.round.id, stillActive.id);
  assert.equal((await playerAfter.request('/api/player/requests', requestPayload)).body.balance, 24982);

  const ownerAfter = client(first.origin, new Map(owner.cookies));
  assert.equal((await ownerAfter.session()).username, username);
  const retry = await ownerAfter.request(wallet, change);
  assert.equal(retry.status, 200);
  assert.deepEqual(retry.body, { revision: 1, duplicate: true });
  const history = await ownerAfter.request(wallet + '/history');
  assert.deepEqual(history.body.versions.map(row => [row.revision, row.identifier, row.previousIdentifier, row.action, row.actor]),
    [[1, 'DEMO_PROCESS_BSC', 'DEMO_USDT_BSC', 'replace,settings', username], [0, 'DEMO_USDT_BSC', null, 'seed', 'System']]);

  const second = await start(time + 30_000);
  const peer = client(second.origin, new Map(owner.cookies));
  assert.equal((await peer.session()).username, username);
  const sol = '/api/owner/wallets/SOL/solana';
  const code = totp.generate({ timestamp: time + 30_000 });
  const attempts = await Promise.all([
    ownerAfter.request(sol, edit('DEMO_PROCESS_SOL_ONE', code)),
    peer.request(sol, edit('DEMO_PROCESS_SOL_TWO', code)),
  ]);
  assert.deepEqual(attempts.map(result => result.status).sort(), [200, 409]);
  const written = (await ownerAfter.request(sol + '/history')).body.versions;
  assert.equal(written.length, 1);
  assert.match(written[0].identifier, /^DEMO_PROCESS_SOL_(ONE|TWO)$/);
});
