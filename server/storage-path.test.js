import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { databasePath } from './storage-path.js';

test('SQLite path stays out of the served and copied asset directories', async t => {
  const project = await mkdtemp(join(tmpdir(), 'casino-storage-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  assert.equal(databasePath('data/casino.sqlite', project), join(project, 'data', 'casino.sqlite'));
  assert.equal(databasePath('public-data/owner.db', project), join(project, 'public-data', 'owner.db'));
  for (const name of ['dist', 'public']) {
    await mkdir(join(project, name));
    assert.throws(() => databasePath(join(name, 'missing', 'casino.sqlite'), project), /outside dist and public/);
  }
  await symlink(join(project, 'public'), join(project, 'alias'), 'junction');
  assert.throws(() => databasePath('alias/casino.sqlite', project), /outside dist and public/);
});
