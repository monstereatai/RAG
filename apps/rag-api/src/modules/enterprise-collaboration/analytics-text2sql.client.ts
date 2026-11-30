import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { AnalyticsSemanticDataset } from './analytics-semantics';

const maxResponseBytes = 512 * 1024;
const scopeHeader = 'X-RAG-Text2SQL-Scope';
export const analyticsMaxRows = 100;

export function analyticsScopeFingerprint({
  tenantId,
  projectId,
  id,
  catalog,
}: {
  tenantId: string;
  projectId: string;
  id: string;
  catalog: Pick<AnalyticsSemanticDataset, 'tables'>;
}): string {
  const tables = [...catalog.tables]
    .sort((left, right) => (left.name < right.name ? -1 : 1))
    .map(({ name, columns }) => [name, columns.map(({ name }) => name).sort()]);
  return createHash('sha256')
    .update(JSON.stringify([tenantId, projectId, id, tables]), 'utf8')
    .digest('hex');
}

const cell = z.union([
  z.string().max(4096),
  z
    .number()
    .finite()
    .refine((value) => !Number.isInteger(value) || Number.isSafeInteger(value)),
  z.boolean(),
  z.null(),
]);
const queryFields = {
  sql: z.string().max(16_384).nullable().optional(),
  columns: z.array(z.string().min(1).max(128)).max(100),
  rows: z.array(z.record(z.string(), cell)).max(analyticsMaxRows),
  row_count: z.number().int().min(0),
  truncated: z.boolean(),
  parameters: z
    .record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/), cell)
    .optional(),
};
const resultSet = z.object({
  ...queryFields,
  status: z.enum(['completed', 'failed']),
});
const response = z.object({
  ...queryFields,
  session_id: z.string(),
  mode: z.string().optional(),
  status: z.enum(['completed', 'partial', 'clarification_required']),
  result_sets: z.array(resultSet).max(4).default([]),
});
export type AnalyticsText2SqlFailureCode =
  | 'timeout'
  | 'denied'
  | 'query_rejected'
  | 'unavailable'
  | 'invalid_response';

export class AnalyticsText2SqlFailure extends Error {
  constructor(readonly code: AnalyticsText2SqlFailureCode) {
    super(code);
  }
}

function table(value: z.infer<typeof resultSet>, limit: number) {
  if (value.status === 'failed')
    return { status: 'failed' as const, code: 'query_rejected' as const };
  if (
    !value.sql?.trim() ||
    !value.columns.length ||
    value.rows.length > limit ||
    value.row_count !== value.rows.length ||
    new Set(value.columns).size !== value.columns.length ||
    value.rows.some(
      (row) =>
        Object.keys(row).length !== value.columns.length ||
        value.columns.some((column) => !Object.hasOwn(row, column)),
    )
  ) {
    throw new AnalyticsText2SqlFailure('invalid_response');
  }
  const rows = value.rows.map((row) =>
    value.columns.map((column) => row[column]),
  );
  const nonNullCounts = Array<number>(value.columns.length).fill(0);
  for (const row of rows) {
    for (const [index, cell] of row.entries()) {
      if (cell !== null) nonNullCounts[index]++;
    }
  }
  return {
    status: 'completed' as const,
    sql: value.sql,
    ...(value.parameters ? { parameters: value.parameters } : {}),
    columns: value.columns,
    rows,
    nonNullCounts,
    rowCount: value.row_count,
    truncated: value.truncated,
  };
}

export type AnalyticsGatewaySource = {
  endpoint: string;
  credential: string;
  scopeFingerprint: string;
};
const preview = z.object({
  sql: z
    .string()
    .trim()
    .min(1)
    .refine((value) => Buffer.byteLength(value) <= 16_384),
  max_rows: z.number().int().min(1).max(analyticsMaxRows),
});

@Injectable()
export class AnalyticsText2SqlClient {
  async query(
    source: AnalyticsGatewaySource,
    input: { question: string; sessionId: string; maxRows: number },
  ) {
    return this.result(
      source,
      '',
      {
        question: input.question,
        session_id: input.sessionId,
        max_rows: input.maxRows,
      },
      input.sessionId,
      input.maxRows,
    );
  }

  async previewSql(
    source: AnalyticsGatewaySource,
    sql: string,
    maxRows: number,
  ) {
    const data = await this.request(source, '/sql/preview', {
      sql,
      max_rows: maxRows,
    });
    const parsed = preview.safeParse(data);
    if (!parsed.success || parsed.data.max_rows > maxRows) {
      throw new AnalyticsText2SqlFailure('invalid_response');
    }
    return { sql: parsed.data.sql, maxRows: parsed.data.max_rows };
  }

  async executeSql(
    source: AnalyticsGatewaySource,
    sql: string,
    maxRows: number,
    sessionId: string,
  ) {
    return this.result(
      source,
      '/sql/execute',
      { sql, max_rows: maxRows, session_id: sessionId },
      sessionId,
      maxRows,
    );
  }

  private async result(
    source: AnalyticsGatewaySource,
    suffix: string,
    body: object,
    sessionId: string,
    maxRows: number,
  ) {
    const parsed = response.safeParse(await this.request(source, suffix, body));
    if (!parsed.success || parsed.data.session_id !== sessionId) {
      throw new AnalyticsText2SqlFailure('invalid_response');
    }
    const data = parsed.data;
    if (data.status === 'clarification_required') {
      if (suffix) throw new AnalyticsText2SqlFailure('invalid_response');
      return { status: data.status, results: [] };
    }
    const results = (
      data.result_sets.length
        ? data.result_sets
        : [{ ...data, status: 'completed' as const }]
    ).map((value) => table(value, maxRows));
    if (
      !results.some(({ status }) => status === 'completed') ||
      (data.status === 'completed' &&
        results.some(({ status }) => status === 'failed')) ||
      (suffix &&
        (data.mode !== 'manual_sql' ||
          data.status !== 'completed' ||
          results.length !== 1))
    ) {
      throw new AnalyticsText2SqlFailure('invalid_response');
    }
    return { status: data.status, results };
  }

  private async request(
    source: AnalyticsGatewaySource,
    suffix: string,
    body: object,
  ): Promise<unknown> {
    const signal = AbortSignal.timeout(25_000);
    try {
      const authHeaders = {
        Authorization: `Bearer ${source.credential}`,
        [scopeHeader]: source.scopeFingerprint,
      };
      const proof = await fetch(source.endpoint, {
        method: 'HEAD',
        signal,
        redirect: 'error',
        cache: 'no-store',
        headers: authHeaders,
      });
      if (proof.status === 401 || proof.status === 403)
        throw new AnalyticsText2SqlFailure('denied');
      if (
        proof.status !== 204 ||
        proof.headers.get(scopeHeader) !== source.scopeFingerprint
      ) {
        throw new AnalyticsText2SqlFailure('invalid_response');
      }
      const result = await fetch(source.endpoint + suffix, {
        method: 'POST',
        signal,
        redirect: 'error',
        cache: 'no-store',
        headers: {
          ...authHeaders,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(body),
      });
      if (!result.ok) {
        await result.body?.cancel();
        if (result.status === 401 || result.status === 403)
          throw new AnalyticsText2SqlFailure('denied');
        if (result.status === 408 || result.status === 504)
          throw new AnalyticsText2SqlFailure('timeout');
        if (result.status === 400 || result.status === 422)
          throw new AnalyticsText2SqlFailure('query_rejected');
        throw new AnalyticsText2SqlFailure('unavailable');
      }
      if (result.headers.get(scopeHeader) !== source.scopeFingerprint) {
        await result.body?.cancel().catch(() => undefined);
        throw new AnalyticsText2SqlFailure('invalid_response');
      }
      return await this.readResponse(result);
    } catch (error) {
      if (error instanceof AnalyticsText2SqlFailure) throw error;
      throw new AnalyticsText2SqlFailure(
        signal.aborted ? 'timeout' : 'unavailable',
      );
    }
  }

  private async readResponse(result: Response) {
    if (
      !result.body ||
      !result.headers.get('content-type')?.includes('application/json') ||
      Number(result.headers.get('content-length')) > maxResponseBytes
    ) {
      await result.body?.cancel();
      throw new AnalyticsText2SqlFailure('invalid_response');
    }
    const reader = result.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.length;
        if (size > maxResponseBytes)
          throw new AnalyticsText2SqlFailure('invalid_response');
        chunks.push(part.value);
      }
    } finally {
      await reader.cancel();
      reader.releaseLock();
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    } catch {
      throw new AnalyticsText2SqlFailure('invalid_response');
    }
  }
}
