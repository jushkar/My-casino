import { databasePath } from '../server/storage-path.js';

databasePath(process.env.OWNER_DATA_FILE ?? 'data/casino.sqlite');
