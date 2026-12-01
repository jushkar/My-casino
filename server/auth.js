import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Secret, TOTP } from 'otpauth';

const derive = promisify(scrypt);
export const digest = input => createHash('sha256').update(input).digest('hex');
export const same = (left, right) => timingSafeEqual(Buffer.from(digest(left), 'hex'), Buffer.from(digest(right), 'hex'));

const passwordCost = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt, 64, passwordCost);
  return 'v2:' + salt + ':' + key.toString('hex');
}

export async function verifyPassword(password, stored) {
  const versioned = stored?.startsWith('v2:');
  const salt = stored?.split(':')[versioned ? 1 : 0] ?? 'missing-owner';
  const key = await derive(password, salt, 64, stored && !versioned ? {} : passwordCost);
  const computed = (versioned ? 'v2:' : '') + salt + ':' + key.toString('hex');
  return Boolean(stored && same(stored, computed));
}

export const newSecret = () => new Secret({ size: 20 }).base32;

export function codeStep(secret, token, lastStep = -1) {
  const timestamp = Date.now();
  const totp = new TOTP({ secret: Secret.fromBase32(secret) });
  const delta = totp.validate({ token, timestamp, window: 1 });
  const step = Math.floor(timestamp / 30_000) + delta;
  return delta !== null && step > lastStep ? step : null;
}

export function secretBox(key) {
  return {
    seal(value) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
    },
    open(value) {
      const bytes = Buffer.from(value, 'base64url');
      const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
      decipher.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
    },
  };
}
