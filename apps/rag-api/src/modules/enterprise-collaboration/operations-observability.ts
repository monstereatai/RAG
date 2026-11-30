import { z } from 'zod';
import { resourceId } from './collaboration.dto';

const identifier = z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_-]{0,127}$/);
const metricName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_:]{0,127}$/);
const credentialsName = z.string().regex(/^[A-Z_][A-Z0-9_]{0,127}$/);
const displayName = z.string().trim().min(1).max(120);
const isoTime = z.string().datetime({ offset: true });
const traceIdPattern = /^(?!0{32}$)[0-9a-f]{32}$/;
const spanIdPattern = /^(?!0{16}$)[0-9a-f]{16}$/;
export const operationsLogLevel = z.enum([
  'TRACE',
  'DEBUG',
  'INFO',
  'WARN',
  'WARNING',
  'ERROR',
  'FATAL',
]);
export type OperationsLogLevel = z.infer<typeof operationsLogLevel>;
const changeType = z.enum([
  'deployment',
  'rollback',
  'configuration',
  'feature_flag',
  'infrastructure',
]);
const changeOutcome = z.enum(['started', 'succeeded', 'failed', 'cancelled']);
const revision = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._+:-]{0,127}$/);
const firingMetric = 'ALERTS';
const maxWindowMs = 24 * 60 * 60 * 1000;
const maxBytes = 512 * 1024;
const maxEvents = 50;
const maxSeries = 12;
const maxSamples = 120;
const timeoutMs = 5_000;
const maxLogSummary = 500;

const webUrl = z
  .string()
  .max(2_048)
  .url()
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return (
      ['https:', 'http:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.search
    );
  });
const providerUrl = webUrl.refine((value) => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    !url.hash &&
    (url.protocol === 'https:' ||
      (url.protocol === 'http:' &&
        ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)))
  );
});
const providerInput = z.object({
  baseUrl: providerUrl,
  credentialEnv: credentialsName,
});

export const operationsSourceInput = z
  .object({
    id: resourceId,
    label: displayName,
    tenantId: resourceId,
    projectIds: z.array(resourceId).min(1).max(100),
    service: identifier,
    environment: identifier,
    knowledgeBaseId: resourceId.optional(),
    runbookLinks: z
      .array(z.object({ title: displayName, url: webUrl }).strict())
      .max(20)
      .optional(),
    openObserve: providerInput
      .extend({
        organization: identifier,
        logsStream: identifier.optional(),
        logsTraceId: z.boolean().optional(),
        logsSummary: z.boolean().optional(),
        tracesStream: identifier.optional(),
        changesStream: identifier.optional(),
      })
      .strict()
      .optional(),
    prometheus: providerInput
      .extend({
        metricNames: z.array(metricName).max(30).default([]),
        alerts: z.boolean().optional(),
      })
      .strict()
      .refine(
        (config) => config.metricNames.length > 0 || config.alerts === true,
      )
      .optional(),
  })
  .strict();

export type OperationsSource = z.infer<typeof operationsSourceInput>;
export type OperationsScope = Pick<OperationsSource, 'service' | 'environment'>;
export type OperationsWindow = { from: string; to: string };
export type OperationsObservationInput = {
  traceId?: string;
  metric?: string;
  logLevel?: OperationsLogLevel;
};
export type OperationsCredentials = (name: string) => string | undefined;

export type OperationsTool =
  | 'logs'
  | 'traces'
  | 'metrics'
  | 'alerts'
  | 'changes';
export type OperationsEvidence = {
  sourceId: string;
  service: string;
  environment: string;
  timestamp: string;
} & (
  | {
      kind: 'log';
      level?: string;
      traceId?: string;
      summary?: string;
      summaryTruncated?: true;
    }
  | { kind: 'span'; traceId: string; spanId: string; status?: string }
  | { kind: 'metric'; metric: string; value: string }
  | { kind: 'alert'; alertName: string }
  | {
      kind: 'change';
      changeId: string;
      changeType: z.infer<typeof changeType>;
      revision?: string;
      outcome?: z.infer<typeof changeOutcome>;
    }
);

export type OperationsToolResult =
  | { status: 'completed'; evidence: OperationsEvidence[]; limited: boolean }
  | { status: 'failed' | 'unavailable' | 'skipped'; code: string };

type Milliseconds = { from: number; to: number };
type ReadTool = () => Promise<{
  evidence: OperationsEvidence[];
  limited: boolean;
}>;
type ProviderErrorCode =
  | 'provider_denied'
  | 'provider_unreachable'
  | 'provider_response_invalid'
  | 'provider_response_too_large'
  | 'provider_timeout';

class ProviderError extends Error {
  constructor(readonly code: ProviderErrorCode) {
    super(code);
  }
}

function authorization(
  config: { credentialEnv: string } | undefined,
  credentials: OperationsCredentials,
) {
  const value = config && credentials(config.credentialEnv);
  return value && /^(?:Basic|Bearer) [!-~]{1,4096}$/.test(value)
    ? value
    : undefined;
}

export function availability(
  source: OperationsSource,
  credentials: OperationsCredentials,
) {
  const openObserve = authorization(source.openObserve, credentials);
  const prometheus = authorization(source.prometheus, credentials);
  return {
    logs:
      openObserve && source.openObserve?.logsStream
        ? 'configured'
        : 'unavailable',
    traces:
      openObserve && source.openObserve?.tracesStream
        ? 'configured'
        : 'unavailable',
    metrics:
      prometheus && source.prometheus?.metricNames.length
        ? 'configured'
        : 'unavailable',
    alerts:
      prometheus && source.prometheus?.alerts ? 'configured' : 'unavailable',
    changes:
      openObserve && source.openObserve?.changesStream
        ? 'configured'
        : 'unavailable',
  } as const;
}

function providerEndpoint(base: string, path: string) {
  const url = new URL(base);
  url.pathname = url.pathname.replace(/\/+$/, '') + path;
  return url;
}

async function boundedJson(
  url: URL,
  auth: string,
  options?: RequestInit,
): Promise<unknown> {
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const response = await fetch(url, {
      ...options,
      headers: {
        ...options?.headers,
        accept: 'application/json',
        authorization: auth,
      },
      redirect: 'error',
      signal,
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new ProviderError(
        response.status === 401 || response.status === 403
          ? 'provider_denied'
          : 'provider_unreachable',
      );
    }
    if (Number(response.headers.get('content-length')) > maxBytes) {
      await response.body.cancel();
      throw new ProviderError('provider_response_too_large');
    }
    const reader = response.body.getReader();
    let length = 0;
    const chunks: Uint8Array[] = [];
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > maxBytes) {
          await reader.cancel();
          throw new ProviderError('provider_response_too_large');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    try {
      return JSON.parse(
        Buffer.concat(chunks, length).toString('utf8'),
      ) as unknown;
    } catch {
      throw new ProviderError('provider_response_invalid');
    }
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new ProviderError(
      signal.aborted ? 'provider_timeout' : 'provider_unreachable',
    );
  }
}

const searchEnvelope = z.object({
  hits: z.array(z.unknown()),
  total: z.number().optional(),
  is_partial: z.boolean().optional(),
});
const observationRow = z.object({
  _timestamp: z.number(),
  service_name: z.string(),
  environment: z.string(),
  level: z.string().nullish(),
  trace_id: z.string().nullish(),
  span_id: z.string().nullish(),
  span_status: z.string().nullish(),
  redacted_summary: z.string().nullish(),
  change_id: identifier.nullish(),
  change_type: changeType.nullish(),
  revision: revision.nullish(),
  outcome: changeOutcome.nullish(),
});
const prometheusEnvelope = z.object({
  status: z.literal('success'),
  data: z.object({
    resultType: z.literal('matrix'),
    result: z.array(z.unknown()),
  }),
  warnings: z.array(z.string()).optional(),
});
const prometheusSeries = z.object({
  metric: z.object({
    __name__: z.string(),
    service: z.string(),
    environment: z.string(),
    alertname: z.string().optional(),
    alertstate: z.string().optional(),
  }),
  values: z.array(z.tuple([z.number(), z.string()])),
});

function inWindow(ms: number, window: Milliseconds) {
  return ms >= window.from && ms <= window.to;
}

function evidenceBase(source: OperationsSource, ms: number) {
  return {
    sourceId: source.id,
    service: source.service,
    environment: source.environment,
    timestamp: new Date(ms).toISOString(),
  };
}

function knownValue(
  input: string | null | undefined,
  allowed: readonly string[],
) {
  const normalized = input?.toUpperCase();
  return normalized && allowed.includes(normalized) ? normalized : undefined;
}

function logSummary(input: string | null | undefined) {
  // The configured source must redact this field before ingestion.
  const normalized = input
    ?.replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!normalized) return {};
  const characters = Array.from(normalized);
  return characters.length > maxLogSummary
    ? {
        summary: characters.slice(0, maxLogSummary).join(''),
        summaryTruncated: true as const,
      }
    : { summary: normalized };
}

type SearchStream =
  | {
      kind: 'logs';
      name: string;
      includeTraceId: boolean;
      includeSummary: boolean;
      level?: OperationsLogLevel;
      traceId?: string;
    }
  | { kind: 'traces'; name: string; traceId: string }
  | { kind: 'changes'; name: string };

async function readOpenObserve(
  source: OperationsSource,
  config: NonNullable<OperationsSource['openObserve']>,
  stream: SearchStream,
  auth: string,
  window: Milliseconds,
) {
  // Identifiers and scope values come from the validated server-owned registry.
  const url = providerEndpoint(
    config.baseUrl,
    '/api/' + config.organization + '/_search',
  );
  url.searchParams.set('type', stream.kind === 'traces' ? 'traces' : 'logs');
  const scoped = '_timestamp, service_name, environment';
  const fields =
    stream.kind === 'traces'
      ? 'trace_id, span_id, span_status'
      : stream.kind === 'changes'
        ? 'change_id, change_type, revision, outcome'
        : 'level' +
          (stream.includeTraceId ? ', trace_id' : '') +
          (stream.includeSummary ? ', redacted_summary' : '');
  const scope = `service_name = '${source.service}' AND environment = '${source.environment}'`;
  const traceFilter =
    stream.kind !== 'changes' && stream.traceId
      ? ` AND trace_id = '${stream.traceId}'`
      : '';
  const levelFilter =
    stream.kind === 'logs' && stream.level
      ? ` AND upper(level) = '${stream.level}'`
      : '';
  const sql = `SELECT ${scoped}, ${fields} FROM "${stream.name}" WHERE ${scope}${traceFilter}${levelFilter} ORDER BY _timestamp DESC LIMIT ${maxEvents}`;
  const payload = await boundedJson(url, auth, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      query: {
        sql,
        start_time: window.from * 1_000,
        end_time: window.to * 1_000,
        from: 0,
        size: maxEvents,
      },
      timeout: 4,
    }),
  });
  const response = searchEnvelope.safeParse(payload);
  if (!response.success) throw new ProviderError('provider_response_invalid');

  const evidence: OperationsEvidence[] = [];
  for (const hit of response.data.hits.slice(0, maxEvents)) {
    const row = observationRow.safeParse(hit);
    if (!row.success) continue;
    const data = row.data;
    const timestamp = data._timestamp / 1_000;
    if (
      !inWindow(timestamp, window) ||
      data.service_name !== source.service ||
      data.environment !== source.environment
    )
      continue;
    const base = evidenceBase(source, timestamp);
    if (stream.kind === 'traces') {
      if (
        data.trace_id !== stream.traceId ||
        !data.span_id ||
        !spanIdPattern.test(data.span_id)
      )
        continue;
      evidence.push({
        ...base,
        kind: 'span',
        traceId: stream.traceId,
        spanId: data.span_id,
        status: knownValue(data.span_status, ['OK', 'ERROR', 'UNSET']),
      });
    } else if (stream.kind === 'changes') {
      if (!data.change_id || !data.change_type) continue;
      evidence.push({
        ...base,
        kind: 'change',
        changeId: data.change_id,
        changeType: data.change_type,
        ...(data.revision ? { revision: data.revision } : {}),
        ...(data.outcome ? { outcome: data.outcome } : {}),
      });
    } else {
      const correlatedTrace = stream.includeTraceId
        ? data.trace_id?.toLowerCase()
        : undefined;
      const level = knownValue(data.level, operationsLogLevel.options);
      if (
        (stream.level && level !== stream.level) ||
        (stream.traceId && correlatedTrace !== stream.traceId)
      )
        continue;
      evidence.push({
        ...base,
        kind: 'log',
        ...(correlatedTrace && traceIdPattern.test(correlatedTrace)
          ? { traceId: correlatedTrace }
          : {}),
        level,
        ...(stream.includeSummary ? logSummary(data.redacted_summary) : {}),
      });
    }
  }
  return {
    evidence,
    limited:
      response.data.is_partial === true ||
      (response.data.total ?? response.data.hits.length) >= maxEvents,
  };
}

async function readPrometheus(
  source: OperationsSource,
  config: NonNullable<OperationsSource['prometheus']>,
  auth: string,
  window: Milliseconds,
  metric: string,
  tool: 'metrics' | 'alerts',
) {
  const url = providerEndpoint(config.baseUrl, '/api/v1/query_range');
  const alertFilter = tool === 'alerts' ? ',alertstate="firing"' : '';
  const step = Math.max(
    15,
    Math.ceil((window.to - window.from) / (1_000 * maxSamples)),
  );
  url.search = new URLSearchParams({
    query: `${metric}{service="${source.service}",environment="${source.environment}"${alertFilter}}`,
    start: String(window.from / 1_000),
    end: String(window.to / 1_000),
    step: String(step),
    timeout: '4s',
    limit: String(maxSeries),
  }).toString();
  const response = prometheusEnvelope.safeParse(await boundedJson(url, auth));
  if (!response.success) throw new ProviderError('provider_response_invalid');

  const series = response.data.data.result;
  const evidence: OperationsEvidence[] = [];
  let limited =
    series.length >= maxSeries || Boolean(response.data.warnings?.length);
  for (const entry of series.slice(0, maxSeries)) {
    const parsed = prometheusSeries.safeParse(entry);
    if (!parsed.success) continue;
    const { metric: labels, values } = parsed.data;
    if (
      labels.__name__ !== metric ||
      labels.service !== source.service ||
      labels.environment !== source.environment
    )
      continue;
    const alertName = identifier.safeParse(labels.alertname);
    if (
      tool === 'alerts' &&
      (labels.alertstate !== 'firing' || !alertName.success)
    )
      continue;
    limited ||= values.length > maxSamples;
    for (const [seconds, value] of values.slice(0, maxSamples)) {
      const timestamp = seconds * 1_000;
      if (
        inWindow(timestamp, window) &&
        value.length <= 64 &&
        /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value) &&
        Number.isFinite(Number(value))
      ) {
        const base = evidenceBase(source, timestamp);
        if (tool === 'metrics') {
          evidence.push({ ...base, kind: 'metric', metric, value });
        } else if (alertName.success && Number(value) === 1) {
          evidence.push({ ...base, kind: 'alert', alertName: alertName.data });
        }
      }
    }
  }
  return { evidence, limited };
}

async function run(read: ReadTool): Promise<OperationsToolResult> {
  try {
    return { status: 'completed', ...(await read()) };
  } catch (error) {
    return {
      status: 'failed',
      code:
        error instanceof ProviderError ? error.code : 'provider_unreachable',
    };
  }
}

const unconfigured = {
  status: 'unavailable',
  code: 'provider_not_configured',
} as const;

export async function collect(
  source: OperationsSource,
  window: OperationsWindow,
  input: OperationsObservationInput,
  credentials: OperationsCredentials,
): Promise<Record<OperationsTool, OperationsToolResult>> {
  const config = operationsSourceInput.safeParse(source);
  const from = Date.parse(window.from);
  const to = Date.parse(window.to);
  if (
    !config.success ||
    !isoTime.safeParse(window.from).success ||
    !isoTime.safeParse(window.to).success ||
    !Number.isFinite(from) ||
    !Number.isFinite(to) ||
    to <= from ||
    to - from > maxWindowMs
  ) {
    const invalid = {
      status: 'failed',
      code: config.success ? 'invalid_window' : 'invalid_source',
    } as const;
    return {
      logs: invalid,
      traces: invalid,
      metrics: invalid,
      alerts: invalid,
      changes: invalid,
    };
  }
  const { openObserve, prometheus } = config.data;
  const openObserveAuth = authorization(openObserve, credentials);
  const prometheusAuth = authorization(prometheus, credentials);
  const traceId = input.traceId?.toLowerCase();
  const logLevel = operationsLogLevel.optional().safeParse(input.logLevel);
  const logTraceId =
    logLevel.success && logLevel.data && openObserve?.logsTraceId
      ? traceId
      : undefined;
  const metric = input.metric ?? prometheus?.metricNames[0];
  const logStream = openObserve?.logsStream;
  const traceStream = openObserve?.tracesStream;
  const selectedWindow = { from, to };
  const changesStream = openObserve?.changesStream;
  const [logs, traces, metrics, alerts, changes] = await Promise.all([
    openObserve && openObserveAuth && logStream
      ? !logLevel.success
        ? ({ status: 'failed', code: 'invalid_log_level' } as const)
        : logTraceId && !traceIdPattern.test(logTraceId)
          ? ({ status: 'failed', code: 'invalid_trace_id' } as const)
          : run(() =>
              readOpenObserve(
                config.data,
                openObserve,
                {
                  kind: 'logs',
                  name: logStream,
                  includeTraceId: openObserve.logsTraceId === true,
                  includeSummary: openObserve.logsSummary === true,
                  level: logLevel.data,
                  traceId: logTraceId,
                },
                openObserveAuth,
                selectedWindow,
              ),
            )
      : unconfigured,
    openObserve && openObserveAuth && traceStream
      ? traceId
        ? traceIdPattern.test(traceId)
          ? run(() =>
              readOpenObserve(
                config.data,
                openObserve,
                { kind: 'traces', name: traceStream, traceId },
                openObserveAuth,
                selectedWindow,
              ),
            )
          : ({ status: 'failed', code: 'invalid_trace_id' } as const)
        : ({ status: 'skipped', code: 'trace_id_required' } as const)
      : unconfigured,
    prometheus && prometheusAuth && metric
      ? prometheus.metricNames.includes(metric)
        ? run(() =>
            readPrometheus(
              config.data,
              prometheus,
              prometheusAuth,
              selectedWindow,
              metric,
              'metrics',
            ),
          )
        : ({ status: 'failed', code: 'metric_not_allowed' } as const)
      : unconfigured,
    prometheus?.alerts && prometheusAuth
      ? run(() =>
          readPrometheus(
            config.data,
            prometheus,
            prometheusAuth,
            selectedWindow,
            firingMetric,
            'alerts',
          ),
        )
      : unconfigured,
    openObserve && openObserveAuth && changesStream
      ? run(() =>
          readOpenObserve(
            config.data,
            openObserve,
            { kind: 'changes', name: changesStream },
            openObserveAuth,
            selectedWindow,
          ),
        )
      : unconfigured,
  ]);
  return { logs, traces, metrics, alerts, changes };
}
