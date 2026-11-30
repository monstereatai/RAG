import {
  AnalyticsText2SqlClient,
  analyticsScopeFingerprint,
} from './analytics-text2sql.client';

const fingerprint =
  'd67797450b5988ca6c6fe0a8b34d786ddfd91257dc6de4bee513bbc8401738d8';
const scopeHeader = 'X-RAG-Text2SQL-Scope';
const upstream = {
  endpoint: 'https://text2sql.example/api/v1/query',
  credential: 'fixture-capability',
  scopeFingerprint: fingerprint,
};
const request = { question: '计算已授权指标', sessionId: 'run-1', maxRows: 1 };
const result = {
  status: 'completed',
  session_id: request.sessionId,
  sql: 'SELECT 42 AS metric',
  columns: ['metric'],
  rows: [{ metric: '42.00' }],
  row_count: 1,
  truncated: false,
};
function json(
  value: unknown,
  status = 200,
  scope: string | null = fingerprint,
) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json',
      ...(scope === null ? {} : { [scopeHeader]: scope }),
    },
  });
}

function attest(scope = fingerprint, status = 204) {
  return new Response(null, { status, headers: { [scopeHeader]: scope } });
}

describe('AnalyticsText2SqlClient', () => {
  const client = new AnalyticsText2SqlClient();
  afterEach(() => jest.restoreAllMocks());

  it('hashes the source identity and case-sensitive ASCII-sorted schema', () => {
    const source = {
      tenantId: 'tenant-a',
      projectId: 'p001',
      id: 'sales',
      catalog: {
        tables: [
          { name: 'a_view', columns: [{ name: 'z' }, { name: 'a' }] },
          { name: 'Z_view', columns: [{ name: 'dt' }, { name: 'Amount' }] },
        ],
      },
    };
    expect(analyticsScopeFingerprint(source)).toBe(fingerprint);
    expect(
      analyticsScopeFingerprint({ ...source, projectId: 'p002' }),
    ).not.toBe(fingerprint);
    expect(
      analyticsScopeFingerprint({
        ...source,
        catalog: { tables: source.catalog.tables.slice(0, 1) },
      }),
    ).not.toBe(fingerprint);
  });

  it('sends a scoped Text2SQL request and preserves decimals and empty results', async () => {
    const send = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(attest())
      .mockResolvedValueOnce(json(result))
      .mockResolvedValueOnce(attest())
      .mockResolvedValueOnce(json({ ...result, rows: [], row_count: 0 }));
    await expect(client.query(upstream, request)).resolves.toMatchObject({
      status: 'completed',
      results: [
        {
          columns: ['metric'],
          rows: [['42.00']],
          rowCount: 1,
          nonNullCounts: [1],
        },
      ],
    });
    await expect(client.query(upstream, request)).resolves.toMatchObject({
      status: 'completed',
      results: [
        { columns: ['metric'], rows: [], rowCount: 0, nonNullCounts: [0] },
      ],
    });
    expect(send.mock.calls[0][1]).toMatchObject({
      method: 'HEAD',
      redirect: 'error',
      cache: 'no-store',
      headers: {
        Authorization: 'Bearer fixture-capability',
        [scopeHeader]: fingerprint,
      },
    });
    const [endpoint, init] = send.mock.calls[1];
    expect(endpoint).toBe(upstream.endpoint);
    expect(init).toMatchObject({
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: 'Bearer fixture-capability',
        [scopeHeader]: fingerprint,
      },
      body: JSON.stringify({
        question: request.question,
        session_id: request.sessionId,
        max_rows: 1,
      }),
    });
  });

  it('previews and executes manual SQL via the separately attested gateway routes', async () => {
    const manual = 'SELECT metric FROM approved_view';
    const normalized = manual + ' LIMIT 1';
    const send = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(attest())
      .mockResolvedValueOnce(json({ sql: normalized, max_rows: 1 }))
      .mockResolvedValueOnce(attest())
      .mockResolvedValueOnce(
        json({ ...result, sql: normalized, mode: 'manual_sql' }),
      );
    await expect(client.previewSql(upstream, manual, 3)).resolves.toEqual({
      sql: normalized,
      maxRows: 1,
    });
    await expect(
      client.executeSql(upstream, normalized, 1, request.sessionId),
    ).resolves.toMatchObject({
      results: [{ sql: normalized, rows: [['42.00']] }],
    });
    expect(send.mock.calls.map(([url]) => url)).toEqual([
      upstream.endpoint,
      upstream.endpoint + '/sql/preview',
      upstream.endpoint,
      upstream.endpoint + '/sql/execute',
    ]);
  });

  it.each([
    [403, 'denied'],
    [422, 'query_rejected'],
    [504, 'timeout'],
    [502, 'unavailable'],
  ])('maps HTTP %s without exposing upstream detail', async (status, code) => {
    const send = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(attest())
      .mockResolvedValueOnce(
        json({ detail: 'internal diagnostic' }, status, null),
      );
    await expect(client.query(upstream, request)).rejects.toMatchObject({
      code,
      message: code,
    });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it.each([
    [405, fingerprint, 'invalid_response'],
    [204, 'different', 'invalid_response'],
    [403, fingerprint, 'denied'],
  ])(
    'never sends a query to a gateway that cannot attest (%s)',
    async (status, scope, code) => {
      const send = jest
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(attest(scope, status));
      await expect(client.query(upstream, request)).rejects.toMatchObject({
        code,
      });
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0][1]?.method).toBe('HEAD');
    },
  );

  it.each([null, 'f'.repeat(64), `${fingerprint}, ${fingerprint}`])(
    'fails closed for an unverified successful gateway (scope %s)',
    async (scope) => {
      const gatewayResponse = json(result, 200, scope);
      const read = jest.spyOn(gatewayResponse.body!, 'getReader');
      jest
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(attest())
        .mockResolvedValueOnce(gatewayResponse);
      await expect(client.query(upstream, request)).rejects.toMatchObject({
        code: 'invalid_response',
        message: 'invalid_response',
      });
      expect(read).not.toHaveBeenCalled();
    },
  );

  it.each([
    { ...result, session_id: 'another-run' },
    { ...result, rows: [{ metric: '42.00', hidden: 'unexpected' }] },
    { ...result, rows: [{ metric: 9_007_199_254_740_992 }] },
    {
      ...result,
      rows: [{ metric: '42.00' }, { metric: '43.00' }],
      row_count: 2,
    },
  ])(
    'rejects inconsistent results or evidence outside request bounds',
    async (value) => {
      jest
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(attest())
        .mockResolvedValueOnce(json(value));
      await expect(client.query(upstream, request)).rejects.toMatchObject({
        code: 'invalid_response',
      });
    },
  );

  it('enforces the streaming size limit without trusting content-length', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(attest())
      .mockResolvedValueOnce(
        new Response('x'.repeat(512 * 1024 + 1), {
          headers: {
            'content-type': 'application/json',
            [scopeHeader]: fingerprint,
          },
        }),
      );
    await expect(client.query(upstream, request)).rejects.toMatchObject({
      code: 'invalid_response',
    });
  });
});
