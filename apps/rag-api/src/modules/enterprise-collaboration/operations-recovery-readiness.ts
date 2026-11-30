import { z } from 'zod';
import { resourceId } from './collaboration.dto';

const readinessEndpoint = z
  .string()
  .max(2_048)
  .url()
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return (
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' &&
          ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)))
    );
  });

const readinessConfig = z
  .object({
    endpoint: readinessEndpoint,
    credentialEnv: z
      .string()
      .regex(/^[A-Z_][A-Z0-9_]{0,127}$/)
      .optional(),
  })
  .strict();

export const operationsRecoveryInput = z
  .object({
    sourceId: resourceId,
    metric: z.string().regex(/^[A-Za-z_][A-Za-z0-9_:]{0,127}$/),
    operator: z.enum(['min', 'max']),
    threshold: z.number().finite(),
    windowSeconds: z.number().int().min(60).max(3_600),
    settleSeconds: z.number().int().min(0).max(600),
    minDistinctSamples: z.number().int().min(1).max(100),
    maxSampleAgeSeconds: z.number().int().min(1).max(3_600),
    readiness: readinessConfig,
  })
  .strict();

export type OperationsRecoveryConfig = z.infer<typeof operationsRecoveryInput>;

const readinessResponse = z.object({
  service: z.string().min(1).max(128),
  environment: z.string().min(1).max(128),
  status: z.enum(['healthy', 'unhealthy']),
  observedAt: z
    .string()
    .max(64)
    .datetime({ offset: true })
    .refine((value) => Number.isFinite(Date.parse(value))),
});

export type RecoveryReadiness = {
  status: 'healthy' | 'unhealthy' | 'unknown';
  observedAt: string;
  code?: string;
};

const limitBytes = 8_192;
const timeoutMs = 5_000;

async function readProbeBody(response: Response): Promise<unknown> {
  if (!response.body) return undefined;
  if (Number(response.headers.get('content-length')) > limitBytes) {
    await response.body.cancel();
    return undefined;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limitBytes) {
        await reader.cancel();
        return undefined;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(chunks, size).toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

export async function probeRecoveryReadiness(
  config: OperationsRecoveryConfig['readiness'],
  scope: { service: string; environment: string },
  credentials: (name: string) => string | undefined,
): Promise<RecoveryReadiness> {
  const unknown = (code: string): RecoveryReadiness => ({
    status: 'unknown',
    observedAt: new Date().toISOString(),
    code,
  });
  const configured = readinessConfig.safeParse(config);
  if (!configured.success) return unknown('invalid_probe_config');

  const { endpoint, credentialEnv } = configured.data;
  const headers: Record<string, string> = { accept: 'application/json' };
  if (credentialEnv) {
    const credential = credentials(credentialEnv);
    if (
      !credential ||
      credential.length > 4_103 ||
      credential !== credential.trim() ||
      !/^Bearer [A-Za-z0-9._~+/-]+=*$/.test(credential)
    ) {
      return unknown('probe_credentials_unavailable');
    }
    headers.authorization = credential;
  }

  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const response = await fetch(endpoint, {
      method: 'GET',
      headers,
      redirect: 'error',
      signal,
    });
    if (response.status !== 200 && response.status !== 503) {
      await response.body?.cancel();
      return unknown(
        response.status === 401 || response.status === 403
          ? 'probe_access_denied'
          : 'probe_http_error',
      );
    }
    const parsed = readinessResponse.safeParse(await readProbeBody(response));
    if (!parsed.success) return unknown('probe_invalid_response');
    const { service, environment, status, observedAt } = parsed.data;
    if (service !== scope.service || environment !== scope.environment) {
      return unknown('probe_scope_mismatch');
    }
    if (response.status === 503 && status !== 'unhealthy') {
      return unknown('probe_invalid_response');
    }
    return { status, observedAt };
  } catch {
    return unknown(signal.aborted ? 'probe_timeout' : 'probe_unreachable');
  }
}
