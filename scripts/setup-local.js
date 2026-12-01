import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

const template = await readFile(new URL('../.env.example', import.meta.url), 'utf8');
const localEnv = template.replace(
  /^(OWNER_ENCRYPTION_KEY|OWNER_BOOTSTRAP_SECRET)=$/gm,
  (_, name) => name + '=' + randomBytes(32).toString('hex'),
);

try {
  await writeFile(new URL('../.env', import.meta.url), localEnv, { flag: 'wx', mode: 0o600 });
  console.log('Created .env. Open it locally to get your OWNER_BOOTSTRAP_SECRET for first-owner setup.');
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  console.log('.env already exists. Kept your existing configuration and secrets.');
}
