import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

const migrations = ['001-owner.sql', '002-wallet-policy.sql', '003-player-accounts.sql'];

export function openStore(filename) {
  mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA recursive_triggers = ON;');
  try {
    transaction(db, () => {
      const { user_version: version } = db.prepare('PRAGMA user_version').get();
      if (version > migrations.length) throw new Error('Unsupported database version');
      for (let index = version; index < migrations.length; index++) {
        db.exec(readFileSync(new URL('./migrations/' + migrations[index], import.meta.url), 'utf8'));
        db.exec('PRAGMA user_version = ' + (index + 1));
      }
    });
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

export function transaction(db, run) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
