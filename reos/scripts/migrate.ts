/**
 * Applies db/migrations/*.sql in filename order, once each, inside a transaction.
 * A changed checksum on an already-applied migration is an error: write a new file.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pool } from '../lib/db';

const dir = join(__dirname, '..', 'db', 'migrations');

async function main() {
  await pool.query(`
    create table if not exists schema_migration (
      filename    text primary key,
      sha256      text not null,
      applied_at  timestamptz not null default now()
    )`);

  const applied = new Map<string, string>(
    (await pool.query<{ filename: string; sha256: string }>('select filename, sha256 from schema_migration'))
      .rows.map((r) => [r.filename, r.sha256]),
  );

  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  let count = 0;

  for (const file of files) {
    const sql = readFileSync(join(dir, file), 'utf8');
    const sha = createHash('sha256').update(sql).digest('hex');
    const previous = applied.get(file);

    if (previous) {
      if (previous !== sha) {
        throw new Error(`${file} was already applied but its contents changed. Add a new migration instead.`);
      }
      continue;
    }

    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query(sql);
      await client.query('insert into schema_migration (filename, sha256) values ($1, $2)', [file, sha]);
      await client.query('commit');
      console.log(`applied ${file}`);
      count += 1;
    } catch (error) {
      await client.query('rollback');
      console.error(`FAILED ${file}`);
      throw error;
    } finally {
      client.release();
    }
  }

  console.log(count === 0 ? 'database already up to date' : `${count} migration(s) applied`);
  await pool.end();
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
