import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  operationsRecoveryInput,
  probeRecoveryReadiness,
} from './operations-recovery-readiness';

const scope = { service: 'checkout', environment: 'staging' };
const observedAt = '2026-11-29T12:30:00+08:00';
const healthy = { ...scope, status: 'healthy', observedAt };
const noCredentials = () => undefined;

async function withTarget(
  handler: (request: IncomingMessage, response: ServerResponse) => void,
  check: (endpoint: string) => Promise<void>,
) {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await check(
      'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/ready',
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

function recovery(endpoint: string) {
  return {
    sourceId: 'checkout-observability',
    metric: 'http_success_ratio',
    operator: 'min',
    threshold: 0.99,
    windowSeconds: 300,
    settleSeconds: 30,
    minDistinctSamples: 2,
    maxSampleAgeSeconds: 90,
    readiness: { endpoint },
  };
}

describe('operations recovery readiness', () => {
  it('accepts strict bounded configuration for HTTPS or loopback HTTP', () => {
    const config = recovery('https://readiness.example.test/service/ready');
    expect(operationsRecoveryInput.parse(config)).toEqual(config);
    expect(
      operationsRecoveryInput.safeParse(recovery('http://[::1]:8080/ready'))
        .success,
    ).toBe(true);
    for (const endpoint of [
      'http://192.0.2.10/ready',
      'https://person@readiness.example.test/ready',
      'https://readiness.example.test/ready?key=example',
      'https://readiness.example.test/ready#fragment',
    ]) {
      expect(
        operationsRecoveryInput.safeParse(recovery(endpoint)).success,
      ).toBe(false);
    }
    for (const changes of [
      { windowSeconds: 59 },
      { settleSeconds: 601 },
      { minDistinctSamples: 0 },
      { maxSampleAgeSeconds: 3_601 },
      { threshold: Infinity },
      { metric: 'sum(http_success_ratio)' },
      { extra: true },
      { readiness: { ...config.readiness, credentialEnv: 'bad-env' } },
    ]) {
      expect(
        operationsRecoveryInput.safeParse({ ...config, ...changes }).success,
      ).toBe(false);
    }
  });

  it('uses a fixed read-only probe, preserves target time and drops unrelated data', async () => {
    const calls: unknown[] = [];
    await withTarget(
      (request, response) => {
        calls.push({
          method: request.method,
          path: request.url,
          auth: request.headers.authorization,
          accept: request.headers.accept,
        });
        response.end(JSON.stringify({ ...healthy, internal: 'discard' }));
      },
      async (endpoint) => {
        const config = { endpoint, credentialEnv: 'OPS_READINESS_FIXTURE' };
        await expect(
          probeRecoveryReadiness(
            config,
            scope,
            () => 'Bearer fixture-readiness',
          ),
        ).resolves.toEqual({ status: 'healthy', observedAt });
      },
    );
    expect(calls).toEqual([
      {
        method: 'GET',
        path: '/ready',
        auth: 'Bearer fixture-readiness',
        accept: 'application/json',
      },
    ]);
  });

  it('reports verified, scoped unhealthy evidence for a valid 503', async () => {
    await withTarget(
      (request, response) => {
        expect(request.headers.authorization).toBeUndefined();
        response
          .writeHead(503)
          .end(JSON.stringify({ ...healthy, status: 'unhealthy' }));
      },
      async (endpoint) => {
        await expect(
          probeRecoveryReadiness({ endpoint }, scope, noCredentials),
        ).resolves.toEqual({ status: 'unhealthy', observedAt });
      },
    );
  });

  it('rejects missing credentials and redirect targets without forwarding authorization', async () => {
    const paths: (string | undefined)[] = [];
    await withTarget(
      (request, response) => {
        paths.push(request.url);
        response.writeHead(302, { location: '/other' }).end();
      },
      async (endpoint) => {
        const config = { endpoint, credentialEnv: 'OPS_READINESS_FIXTURE' };
        for (const credential of [undefined, 'Basic invalid', 'Bearer bad\n']) {
          await expect(
            probeRecoveryReadiness(config, scope, () => credential),
          ).resolves.toMatchObject({
            status: 'unknown',
            code: 'probe_credentials_unavailable',
          });
        }
        await expect(
          probeRecoveryReadiness(
            config,
            scope,
            () => 'Bearer fixture-readiness',
          ),
        ).resolves.toMatchObject({
          status: 'unknown',
          code: 'probe_unreachable',
        });
      },
    );
    expect(paths).toEqual(['/ready']);
  });

  it('aborts a stalled response body within the probe deadline', async () => {
    const deadline = AbortSignal.timeout.bind(AbortSignal);
    const timeout = jest
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation(() => deadline(100));
    try {
      await withTarget(
        (_request, response) => {
          response.writeHead(200);
          response.write('{"service":');
        },
        async (endpoint) => {
          await expect(
            probeRecoveryReadiness({ endpoint }, scope, noCredentials),
          ).resolves.toMatchObject({
            status: 'unknown',
            code: 'probe_timeout',
          });
        },
      );
      expect(timeout).toHaveBeenCalledWith(5_000);
    } finally {
      timeout.mockRestore();
    }
  });

  it.each([
    [
      200,
      JSON.stringify({ ...healthy, environment: 'production' }),
      'probe_scope_mismatch',
    ],
    [
      200,
      JSON.stringify({ ...healthy, observedAt: 'yesterday' }),
      'probe_invalid_response',
    ],
    [503, JSON.stringify(healthy), 'probe_invalid_response'],
    [503, 'unstructured outage', 'probe_invalid_response'],
    [403, 'provider-only sensitive detail', 'probe_access_denied'],
    [
      500,
      JSON.stringify({ ...healthy, status: 'unhealthy' }),
      'probe_http_error',
    ],
    [
      200,
      JSON.stringify({ ...healthy, oversize: 'x'.repeat(9_000) }),
      'probe_invalid_response',
    ],
  ])(
    'reports unknown for status %s with invalid or unusable evidence',
    async (status, body, code) => {
      await withTarget(
        (_request, response) => {
          response.writeHead(status);
          response.write(body);
          response.end();
        },
        async (endpoint) => {
          const result = await probeRecoveryReadiness(
            { endpoint },
            scope,
            noCredentials,
          );
          expect(result).toEqual({
            status: 'unknown',
            code,
            observedAt: new Date(result.observedAt).toISOString(),
          });
          expect(result.observedAt).not.toBe(observedAt);
        },
      );
    },
  );
});
