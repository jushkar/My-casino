import { access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildApp } from './app.js';
import { databasePath } from './storage-path.js';

if (process.platform !== 'win32') process.umask(0o077);
const { APP_ORIGIN = 'http://localhost:3001', OWNER_DATA_FILE = 'data/casino.sqlite',
  OWNER_ENCRYPTION_KEY, OWNER_BOOTSTRAP_SECRET, PORT = '3001', HOST = '127.0.0.1' } = process.env;

const origin = new URL(APP_ORIGIN);
if (origin.origin !== APP_ORIGIN || (origin.protocol !== 'https:' &&
    !(origin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)))) {
  throw new Error('APP_ORIGIN must be an HTTPS origin or a loopback HTTP origin');
}
if (origin.protocol === 'http:' && !['localhost', '127.0.0.1', '::1'].includes(HOST)) {
  throw new Error('A local HTTP origin must listen on a loopback host.');
}
if (!/^[a-f0-9]{64}$/i.test(OWNER_ENCRYPTION_KEY ?? '')) throw new Error('Set OWNER_ENCRYPTION_KEY to 32 random bytes in hex');
if (OWNER_BOOTSTRAP_SECRET && OWNER_BOOTSTRAP_SECRET.length < 32) throw new Error('OWNER_BOOTSTRAP_SECRET needs at least 32 characters');

const dist = resolve('dist');
try {
  await access(resolve(dist, 'index.html'));
} catch {
  throw new Error('Run npm run build before starting My Casino.');
}

const app = buildApp({
  origin: APP_ORIGIN,
  filename: databasePath(OWNER_DATA_FILE),
  key: Buffer.from(OWNER_ENCRYPTION_KEY, 'hex'),
  bootstrap: OWNER_BOOTSTRAP_SECRET,
  dist,
});

await app.listen({ host: HOST, port: Number(PORT) });
console.log('My Casino is listening on port %d.', Number(PORT));
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void app.close());
