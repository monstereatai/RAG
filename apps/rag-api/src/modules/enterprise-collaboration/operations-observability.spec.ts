import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  availability,
  collect,
  operationsSourceInput,
  type OperationsObservationInput,
  type OperationsSource,
} from './operations-observability';

const tenantId = 'tenant-a';
const service = 'checkout-v2';
const environment = 'staging';
const traceId = '1'.repeat(32);
const spanId = '2'.repeat(16);
const metric = 'http_requests_total';
const window = {
  from: '2026-11-28T05:00:00.000Z',
  to: '2026-11-28T06:00:00.000Z',
};
const at = Date.parse('2026-11-28T05:30:00.000Z');
const startedAt = Date.parse(window.from);
const endedAt = Date.parse(window.to);
const credentials = (name: string) =>
  ({
    OPS_OPEN_OBSERVE: 'Basic Zml4dHVyZQ==',
    OPS_PROMETHEUS: 'Bearer fixture',
  })[name];
const log = {
  _timestamp: at * 1_000,
  service_name: service,
  environment,
  level: 'error',
};
const span = {
  ...log,
  trace_id: traceId,
  span_id: spanId,
  span_status: 'ERROR',
};
const series = {
  metric: { __name__: metric, service, environment, instance: 'never-exposed' },
  values: [[at / 1_000, '42']],
};

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

async function withProvider(
  handler: Handler,
  check: (url: string) => Promise<void>,
) {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await check('http://127.0.0.1:' + (server.address() as AddressInfo).port);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

function source(baseUrl: string): OperationsSource {
  return operationsSourceInput.parse({
    id: 'ops-source',
    label: 'Checkout telemetry',
    tenantId,
    projectIds: ['operations-project'],
    service,
    environment,
    openObserve: {
      baseUrl: baseUrl + '/gateway',
      organization: 'operations',
      credentialEnv: 'OPS_OPEN_OBSERVE',
      logsStream: 'pod_logs',
      tracesStream: 'pod_traces',
    },
    prometheus: {
      baseUrl,
      credentialEnv: 'OPS_PROMETHEUS',
      metricNames: [metric],
    },
  });
}

function json(res: ServerResponse, body: unknown, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

describe('Operations observability adapters against a local HTTP fixture', () => {
  it('issues exact scoped queries and discards rows outside the authorized scope or time', async () => {
    const requests: {
      method?: string;
      path?: string;
      auth?: string;
      contentType?: string;
      data?: unknown;
    }[] = [];
    await withProvider(
      (req, res) => {
        let body = '';
        req.on('data', (chunk: Buffer) => {
          body += chunk.toString();
        });
        req.on('end', () => {
          const path = new URL(req.url ?? '/', 'http://unused');
          requests.push({
            method: req.method,
            path: req.url,
            auth: req.headers.authorization,
            contentType: req.headers['content-type'],
            data: body ? (JSON.parse(body) as unknown) : undefined,
          });
          if (path.pathname === '/api/v1/query_range') {
            return json(res, {
              status: 'success',
              data: {
                resultType: 'matrix',
                result: [
                  {
                    ...series,
                    values: [...series.values, [at / 1_000, 'NaN'], [0, '3']],
                  },
                  {
                    ...series,
                    metric: { ...series.metric, environment: 'production' },
                  },
                ],
              },
            });
          }
          if (path.searchParams.get('type') === 'traces') {
            return json(res, {
              hits: [
                span,
                { ...span, trace_id: '3'.repeat(32) },
                { ...span, span_id: 'invalid' },
              ],
            });
          }
          json(res, {
            hits: [
              { ...log, message: 'raw secret must not be exposed' },
              { ...log, environment: 'production' },
              { ...log, service_name: 'other-service' },
              { ...log, _timestamp: 100 },
            ],
          });
        });
      },
      async (url) => {
        const configured = source(url);
        expect(availability(configured, credentials)).toEqual({
          logs: 'configured',
          traces: 'configured',
          metrics: 'configured',
          alerts: 'unavailable',
          changes: 'unavailable',
        });
        const result = await collect(
          configured,
          window,
          { traceId, metric },
          credentials,
        );
        const evidence = {
          sourceId: configured.id,
          service,
          environment,
          timestamp: new Date(at).toISOString(),
        };
        expect(result).toEqual({
          alerts: { status: 'unavailable', code: 'provider_not_configured' },
          changes: { status: 'unavailable', code: 'provider_not_configured' },
          logs: {
            status: 'completed',
            limited: false,
            evidence: [{ ...evidence, kind: 'log', level: 'ERROR' }],
          },
          traces: {
            status: 'completed',
            limited: false,
            evidence: [
              { ...evidence, kind: 'span', traceId, spanId, status: 'ERROR' },
            ],
          },
          metrics: {
            status: 'completed',
            limited: false,
            evidence: [{ ...evidence, kind: 'metric', metric, value: '42' }],
          },
        });
        const openObserveTrace = requests.find(({ path }) =>
          path?.endsWith('type=traces'),
        );
        expect(openObserveTrace).toEqual({
          method: 'POST',
          path: '/gateway/api/operations/_search?type=traces',
          auth: 'Basic Zml4dHVyZQ==',
          contentType: 'application/json',
          data: {
            query: {
              sql:
                'SELECT _timestamp, service_name, environment, trace_id, span_id, span_status FROM "pod_traces"' +
                " WHERE service_name = 'checkout-v2' AND environment = 'staging'" +
                " AND trace_id = '" +
                traceId +
                "' ORDER BY _timestamp DESC LIMIT 50",
              start_time: startedAt * 1_000,
              end_time: endedAt * 1_000,
              from: 0,
              size: 50,
            },
            timeout: 4,
          },
        });
        expect(
          requests.find(({ path }) => path?.endsWith('type=logs')),
        ).toMatchObject({
          method: 'POST',
          path: '/gateway/api/operations/_search?type=logs',
          data: {
            query: {
              sql:
                'SELECT _timestamp, service_name, environment, level FROM "pod_logs"' +
                " WHERE service_name = 'checkout-v2' AND environment = 'staging' ORDER BY _timestamp DESC LIMIT 50",
            },
          },
        });
        const prometheusRequest = requests.find(({ path }) =>
          path?.startsWith('/api/v1/query_range'),
        );
        expect(prometheusRequest).toMatchObject({
          method: 'GET',
          auth: 'Bearer fixture',
        });
        expect(
          Object.fromEntries(
            new URL(prometheusRequest?.path ?? '/', url).searchParams,
          ),
        ).toEqual({
          query:
            'http_requests_total{service="checkout-v2",environment="staging"}',
          start: String(startedAt / 1_000),
          end: String(endedAt / 1_000),
          step: '30',
          timeout: '4s',
          limit: '12',
        });
      },
    );
  });

  it('collects firing alerts and pipeline changes with fixed projections and environment fences', async () => {
    const alertLabels = {
      __name__: 'ALERTS',
      service,
      environment,
      alertname: 'CheckoutErrors',
      alertstate: 'firing',
    };
    const change = {
      ...log,
      change_id: 'deploy-42',
      change_type: 'deployment',
      revision: 'v4.2.0',
      outcome: 'succeeded',
      secret: 'raw-event-detail',
    };
    const alerts = {
      status: 'success',
      data: {
        resultType: 'matrix',
        result: [
          {
            metric: alertLabels,
            values: [
              [at / 1_000, '1'],
              [at / 1_000 + 1, '0'],
              [0, '1'],
            ],
          },
          {
            metric: { ...alertLabels, environment: 'production' },
            values: [[at / 1_000, '1']],
          },
          {
            metric: { ...alertLabels, alertstate: 'pending' },
            values: [[at / 1_000, '1']],
          },
          {
            metric: { ...alertLabels, alertname: 'not approved/value' },
            values: [[at / 1_000, '1']],
          },
        ],
      },
    };
    const requests: string[] = [];
    await withProvider(
      (req, res) => {
        const url = new URL(req.url ?? '/', 'http://unused');
        if (url.pathname === '/api/v1/query_range') {
          requests.push(url.searchParams.get('query') ?? '');
          return json(res, alerts);
        }
        let raw = '';
        req.on('data', (chunk: Buffer) => {
          raw += chunk.toString();
        });
        req.on('end', () => {
          const { query } = JSON.parse(raw) as { query: { sql: string } };
          requests.push(url.searchParams.get('type') + ' ' + query.sql);
          return query.sql.includes('"changes"')
            ? json(res, {
                hits: [
                  change,
                  {
                    ...change,
                    change_id: 'optional-fields',
                    revision: null,
                    outcome: null,
                  },
                  { ...change, environment: 'production' },
                  { ...change, change_type: 'unexpected' },
                  { ...change, change_id: 'unapproved/id' },
                  { ...change, revision: 'invalid/revision' },
                  { ...change, _timestamp: 10 },
                ],
              })
            : json(res, {
                hits: [
                  { ...log, trace_id: traceId },
                  { ...log, trace_id: 'invalid' },
                ],
              });
        });
      },
      async (url) => {
        const defaults = source(url);
        const configured = operationsSourceInput.parse({
          ...defaults,
          openObserve: {
            ...defaults.openObserve,
            changesStream: 'changes',
            logsTraceId: true,
          },
          prometheus: { ...defaults.prometheus, metricNames: [], alerts: true },
        });
        expect(availability(configured, credentials)).toEqual({
          logs: 'configured',
          traces: 'configured',
          metrics: 'unavailable',
          alerts: 'configured',
          changes: 'configured',
        });
        const result = await collect(configured, window, {}, credentials);
        const base = {
          sourceId: defaults.id,
          service,
          environment,
          timestamp: new Date(at).toISOString(),
        };
        expect(result).toMatchObject({
          logs: {
            status: 'completed',
            limited: false,
            evidence: [
              { ...base, kind: 'log', level: 'ERROR', traceId },
              { ...base, kind: 'log', level: 'ERROR' },
            ],
          },
          changes: {
            status: 'completed',
            limited: false,
            evidence: [
              {
                ...base,
                kind: 'change',
                changeId: 'deploy-42',
                changeType: 'deployment',
                revision: 'v4.2.0',
                outcome: 'succeeded',
              },
              {
                ...base,
                kind: 'change',
                changeId: 'optional-fields',
                changeType: 'deployment',
              },
            ],
          },
          alerts: {
            status: 'completed',
            limited: false,
            evidence: [{ ...base, kind: 'alert', alertName: 'CheckoutErrors' }],
          },
          metrics: { status: 'unavailable', code: 'provider_not_configured' },
          traces: { status: 'skipped', code: 'trace_id_required' },
        });
        expect(JSON.stringify(result)).not.toMatch(
          /production|raw-event-detail|invalid/,
        );
        expect(requests.sort()).toEqual([
          'ALERTS{service="checkout-v2",environment="staging",alertstate="firing"}',
          'logs SELECT _timestamp, service_name, environment, change_id, change_type, revision, outcome FROM "changes"' +
            " WHERE service_name = 'checkout-v2' AND environment = 'staging' ORDER BY _timestamp DESC LIMIT 50",
          'logs SELECT _timestamp, service_name, environment, level, trace_id FROM "pod_logs"' +
            " WHERE service_name = 'checkout-v2' AND environment = 'staging' ORDER BY _timestamp DESC LIMIT 50",
        ]);
      },
    );
  });

  it('bounds opted-in pre-redacted log previews and applies exact severity and trace scope', async () => {
    const accepted = {
      ...log,
      trace_id: traceId,
      redacted_summary: ' First\n\tcheck\u202e 😀' + '验'.repeat(550),
      message: 'must never expose raw log',
    };
    const requests: string[] = [];
    await withProvider(
      (req, res) => {
        let raw = '';
        req.on('data', (chunk: Buffer) => {
          raw += chunk.toString();
        });
        req.on('end', () => {
          const { query } = JSON.parse(raw) as { query: { sql: string } };
          requests.push(query.sql);
          json(res, {
            hits: [
              accepted,
              { ...accepted, redacted_summary: 'Normal summary' },
              { ...accepted, redacted_summary: '\t\n' },
              { ...accepted, level: 'warn' },
              { ...accepted, trace_id: '3'.repeat(32) },
              { ...accepted, environment: 'production' },
              { ...accepted, _timestamp: 10 },
            ],
          });
        });
      },
      async (url) => {
        const defaults = source(url);
        const configured = operationsSourceInput.parse({
          ...defaults,
          openObserve: {
            baseUrl: defaults.openObserve?.baseUrl,
            organization: defaults.openObserve?.organization,
            credentialEnv: defaults.openObserve?.credentialEnv,
            logsStream: 'pod_logs',
            logsTraceId: true,
            logsSummary: true,
          },
          prometheus: undefined,
        });
        const result = await collect(
          configured,
          window,
          { traceId, logLevel: 'ERROR' },
          credentials,
        );
        expect(result.logs.status).toBe('completed');
        if (result.logs.status !== 'completed') return;
        const base = {
          sourceId: defaults.id,
          service,
          environment,
          timestamp: new Date(at).toISOString(),
        };
        expect(result.logs.evidence).toEqual([
          {
            ...base,
            kind: 'log',
            traceId,
            level: 'ERROR',
            summary: 'First check 😀' + '验'.repeat(487),
            summaryTruncated: true,
          },
          {
            ...base,
            kind: 'log',
            traceId,
            level: 'ERROR',
            summary: 'Normal summary',
          },
          { ...base, kind: 'log', traceId, level: 'ERROR' },
        ]);
        expect(JSON.stringify(result)).not.toMatch(
          /must never expose raw log|production/,
        );
        expect(requests).toEqual([
          'SELECT _timestamp, service_name, environment, level, trace_id, redacted_summary FROM "pod_logs"' +
            " WHERE service_name = 'checkout-v2' AND environment = 'staging' AND trace_id = '" +
            traceId +
            "' AND upper(level) = 'ERROR' ORDER BY _timestamp DESC LIMIT 50",
        ]);
        if (!configured.openObserve) throw Error('missing test fixture');
        const noPreview = {
          ...configured,
          openObserve: { ...configured.openObserve, logsSummary: false },
        };
        const withoutPreview = await collect(
          noPreview,
          window,
          { traceId },
          credentials,
        );
        expect(JSON.stringify(withoutPreview.logs)).not.toMatch(
          /summary|First check/,
        );
        expect(requests[1]).toBe(
          'SELECT _timestamp, service_name, environment, level, trace_id FROM "pod_logs"' +
            " WHERE service_name = 'checkout-v2' AND environment = 'staging' ORDER BY _timestamp DESC LIMIT 50",
        );
        const rejected = await collect(
          noPreview,
          window,
          { logLevel: "ERROR' OR 1=1" } as OperationsObservationInput,
          credentials,
        );
        expect(rejected.logs).toEqual({
          status: 'failed',
          code: 'invalid_log_level',
        });
        expect(requests).toHaveLength(2);
      },
    );
  });

  it('avoids requests for absent credentials, invalid source or dates, and unauthorized queries', async () => {
    const calls: string[] = [];
    await withProvider(
      (req, res) => {
        calls.push(req.url ?? '');
        json(res, { hits: [] });
      },
      async (url) => {
        const configured = source(url);
        const noCredentials = () => undefined;
        expect(availability(configured, noCredentials)).toEqual({
          logs: 'unavailable',
          traces: 'unavailable',
          metrics: 'unavailable',
          alerts: 'unavailable',
          changes: 'unavailable',
        });
        expect(await collect(configured, window, {}, noCredentials)).toEqual({
          logs: { status: 'unavailable', code: 'provider_not_configured' },
          traces: { status: 'unavailable', code: 'provider_not_configured' },
          metrics: { status: 'unavailable', code: 'provider_not_configured' },
          alerts: { status: 'unavailable', code: 'provider_not_configured' },
          changes: { status: 'unavailable', code: 'provider_not_configured' },
        });
        expect(
          await collect(
            configured,
            { ...window, from: 'invalid' },
            {},
            credentials,
          ),
        ).toMatchObject({
          logs: { status: 'failed', code: 'invalid_window' },
        });
        expect(
          await collect(
            configured,
            { ...window, to: '2026-12-01T01:00:00Z' },
            {},
            credentials,
          ),
        ).toMatchObject({
          logs: { status: 'failed', code: 'invalid_window' },
        });
        expect(
          await collect(
            { ...configured, service: "' OR true" },
            window,
            {},
            credentials,
          ),
        ).toMatchObject({
          logs: { status: 'failed', code: 'invalid_source' },
        });
        expect(calls).toEqual([]);
        expect(
          await collect(
            configured,
            window,
            { traceId: "' OR true", metric: 'up{}' },
            credentials,
          ),
        ).toMatchObject({
          traces: { status: 'failed', code: 'invalid_trace_id' },
          metrics: { status: 'failed', code: 'metric_not_allowed' },
        });
        expect(calls).toEqual(['/gateway/api/operations/_search?type=logs']);
        expect(
          await collect(configured, window, {}, credentials),
        ).toMatchObject({
          traces: { status: 'skipped', code: 'trace_id_required' },
        });
      },
    );
  });

  it('rejects redirects, oversized streaming responses, and upstream credential errors without leaking details', async () => {
    const calls: string[] = [];
    await withProvider(
      (req, res) => {
        const path = req.url ?? '';
        calls.push(path);
        if (path.startsWith('/api/v1')) {
          json(res, { diagnostic: 'raw confidential detail' }, 403);
        } else if (path.endsWith('type=logs')) {
          res.writeHead(302, { location: '/credential-target' }).end();
        } else {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.write('x'.repeat(512 * 1024));
          res.end('extra');
        }
      },
      async (url) => {
        expect(
          await collect(source(url), window, { traceId }, credentials),
        ).toEqual({
          logs: { status: 'failed', code: 'provider_unreachable' },
          traces: { status: 'failed', code: 'provider_response_too_large' },
          metrics: { status: 'failed', code: 'provider_denied' },
          alerts: { status: 'unavailable', code: 'provider_not_configured' },
          changes: { status: 'unavailable', code: 'provider_not_configured' },
        });
        expect(calls).toHaveLength(3);
        expect(calls).not.toContain('/credential-target');
      },
    );
  });

  it('rejects malformed and credential-bearing URLs from provider and runbook registries', () => {
    const valid = source('http://127.0.0.1');
    for (const url of [
      'malformed',
      'javascript:alert(1)',
      'https://user:secret@example.test',
      'https://example.test/?token=secret',
    ]) {
      expect(
        operationsSourceInput.safeParse({
          ...valid,
          runbookLinks: [{ title: 'A', url }],
        }).success,
      ).toBe(false);
      expect(
        operationsSourceInput.safeParse({
          ...valid,
          openObserve: { ...valid.openObserve, baseUrl: url },
        }).success,
      ).toBe(false);
    }
    expect(
      operationsSourceInput.safeParse({
        ...valid,
        runbookLinks: [
          { title: 'Triage', url: 'https://example.test/docs#triage' },
        ],
      }).success,
    ).toBe(true);
  });

  it('only permits cleartext monitoring connections to loopback', () => {
    expect(() => source('http://example.test')).toThrow();
    expect(() => source('http://10.0.0.12')).toThrow();
    expect(() => source('https://example.test')).not.toThrow();
    expect(() => source('http://localhost')).not.toThrow();
    expect(() => source('http://[::1]')).not.toThrow();
  });
});
