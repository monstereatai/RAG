import { Client } from 'pg';
import { report } from './lib/workspace-usage-report.mjs';

if (!process.env.POSTGRES_URL) throw new Error('POSTGRES_URL required');
const db = new Client({
  connectionString: process.env.POSTGRES_URL,
  connectionTimeoutMillis: 5000,
});
try {
  await db.connect();
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  console.log(JSON.stringify(await report(db, process.env), null, 2));
} catch (error) {
  console.error('Report failed', error.code, error.position);
  process.exitCode = 1;
} finally {
  await db.query('ROLLBACK').catch(() => {});
  await db.end();
}
