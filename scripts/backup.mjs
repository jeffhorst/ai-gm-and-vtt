// Full-database recovery copy. Never migrate or open the source for writing.
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const Database = createRequire(new URL('../apps/server/package.json', import.meta.url))(
  'better-sqlite3',
);
const source =
  process.env.CAMPAIGN_DB_PATH || resolve(import.meta.dirname, '../data/campaign.sqlite');
const parent = process.argv[2];
if (!parent) throw new Error('Pass an existing private backup directory.');
const db = new Database(source, { readonly: true, fileMustExist: true });
try {
  const destination = resolve(mkdtempSync(resolve(parent, 'vtt-backup-')), 'campaign.sqlite');
  await db.backup(destination);
  const copy = new Database(destination, { readonly: true, fileMustExist: true });
  try {
    if (
      copy.pragma('integrity_check', { simple: true }) !== 'ok' ||
      copy.pragma('foreign_key_check').length
    ) {
      throw new Error('Backup failed integrity or reference checks. Keep the source database.');
    }
    const { count } = copy.prepare('SELECT count(*) AS count FROM campaigns').get();
    console.log(`Verified SQLite copy with ${count} campaign(s) at ${destination}`);
  } finally {
    copy.close();
  }
} finally {
  db.close();
}
