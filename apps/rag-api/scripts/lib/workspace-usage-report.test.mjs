import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from 'pg';
import { costExpressions, rate, report } from './workspace-usage-report.mjs';

test('rejects invalid rates, missing rate is unavailable', () => {
  for (const s of ['-1', 'x', 'Infinity']) assert.throws(() => rate(s));
  assert.equal(rate(undefined), 0);
});

test(
  'pricing and report in a read-only transaction',
  { skip: !process.env.POSTGRES_URL },
  async (t) => {
    const db = new Client({ connectionString: process.env.POSTGRES_URL });
    await db.connect();
    t.after(async () => {
      await db.query('ROLLBACK');
      await db.end();
    });
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    for (const [out, expected] of [
      ['0.02', [2, 0.05, null, null, 0.01, null]],
      [undefined, [2, null, null, null, 0.01, null]],
    ]) {
      const { sql, values } = costExpressions('0.01', out);
      const { rows } = await db.query(
        `SELECT (${sql})::float AS usd FROM
      (VALUES (2,1000,2000,3000),(0,1000,2000,3000),(0,0,0,0),(0,10,10,50),(NULL,1000,0,1000),(-1,100,200,300))
      AS inputs("costUsd","inputTokenCount","outputTokenCount","tokenCount")`,
        values,
      );
      assert.deepEqual(
        rows.map((row) => row.usd),
        expected,
      );
    }
    const result = await report(db, {});
    const { rows } = await db.query(
      'SELECT count(*)::int AS total FROM agent_runs',
    );
    assert.equal(
      result.runs.reduce((n, r) => n + r.runs, 0),
      rows[0].total,
    );
    for (const row of result.runs) {
      assert.equal(row.recorded + row.estimated + row.unknown, row.runs);
      if (row.runs === row.unknown) assert.equal(row.known_usd, null);
    }
    assert.doesNotMatch(
      JSON.stringify(result),
      /"(userId|tenantId|query|answer|filename|snapshot)":/,
    );
  },
);
