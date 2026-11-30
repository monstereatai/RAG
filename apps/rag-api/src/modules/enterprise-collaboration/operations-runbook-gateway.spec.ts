import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  operationsRunbookInput,
  readRunbookState,
  writeRunbookState,
  type RunbookWrite,
} from './operations-runbook-gateway';

const operationId = 'run-9a';
const credential = 'Bearer synthetic-fixture';
const credentials = (name: string) =>
  name === 'OPS_FIXTURE_TOKEN' ? credential : undefined;

function runbook(base: string) {
  return operationsRunbookInput.parse({
    id: 'fixture-runbook',
    label: 'Enable staged feature',
    tenantId: 'tenant-a',
    projectIds: ['operations-project'],
    service: 'checkout',
    environment: 'test',
    endpoint: base + '/controls/staged-feature',
    credentialEnv: 'OPS_FIXTURE_TOKEN',
    setting: 'staged_feature',
    allowedValues: [true],
    risk: 'medium',
    impact: 'Enable the feature for the isolated test service only.',
  });
}

const apply: RunbookWrite = {
  revision: '"v1"',
  operationId,
  phase: 'apply',
  value: true,
};

async function withTarget(
  handler: (request: IncomingMessage, response: ServerResponse) => void,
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

function json(
  response: ServerResponse,
  content: unknown,
  revision: string,
  status = 200,
) {
  response.writeHead(status, {
    'content-type': 'application/json',
    etag: revision,
  });
  response.end(JSON.stringify(content));
}

describe('operations Runbook settings control plane', () => {
  it('reads exact state, fences stale writes, and applies and rolls back with separate idempotency keys', async () => {
    type RequestCapture = {
      method?: string;
      path?: string;
      authorization?: string;
      ifMatch?: string;
      key?: string | string[];
      contentType?: string;
      body?: unknown;
    };
    const calls: RequestCapture[] = [];
    let revision = '"v1"';
    let value = false;
    let mutations = 0;
    await withTarget(
      (request, response) => {
        let input = '';
        request.on('data', (chunk: Buffer) => {
          input += chunk.toString();
        });
        request.on('end', () => {
          const payload = input
            ? (JSON.parse(input) as { operationId: string; value: boolean })
            : undefined;
          calls.push({
            method: request.method,
            path: request.url,
            authorization: request.headers.authorization,
            ifMatch: request.headers['if-match'],
            key: request.headers['idempotency-key'],
            contentType: request.headers['content-type'],
            body: payload,
          });
          if (request.method === 'GET') {
            return json(
              response,
              { value, internalSecret: 'discard' },
              revision,
            );
          }
          if (request.headers['if-match'] !== revision || !payload) {
            return json(response, { internalSecret: 'discard' }, revision, 412);
          }
          value = payload.value;
          mutations++;
          revision = '"v' + (mutations + 1) + '"';
          return json(
            response,
            { value, operationId: payload.operationId, status: 'applied' },
            revision,
          );
        });
      },
      async (url) => {
        const configured = runbook(url);
        const before = await readRunbookState(configured, credentials);
        expect(before).toEqual({ revision: '"v1"', value: false });
        await expect(
          writeRunbookState(configured, credentials, {
            ...apply,
            revision: '"old"',
          }),
        ).rejects.toMatchObject({ code: 'stale', message: 'stale' });
        expect(mutations).toBe(0);
        const applied = await writeRunbookState(configured, credentials, apply);
        expect(applied).toEqual({
          revision: '"v2"',
          operationId,
          status: 'applied',
          value: true,
        });
        await expect(
          writeRunbookState(configured, credentials, {
            phase: 'rollback',
            revision: applied.revision,
            value: before.value,
            operationId,
          }),
        ).resolves.toEqual({
          revision: '"v3"',
          operationId,
          status: 'applied',
          value: false,
        });
        expect(mutations).toBe(2);
      },
    );
    const base = {
      path: '/controls/staged-feature',
      authorization: credential,
    };
    expect(calls).toEqual([
      { ...base, method: 'GET' },
      {
        ...base,
        method: 'POST',
        ifMatch: '"old"',
        key: 'apply:' + operationId,
        contentType: 'application/json',
        body: {
          setting: 'staged_feature',
          operationId,
          value: true,
          phase: 'apply',
        },
      },
      {
        ...base,
        method: 'POST',
        ifMatch: '"v1"',
        key: 'apply:' + operationId,
        contentType: 'application/json',
        body: {
          setting: 'staged_feature',
          operationId,
          value: true,
          phase: 'apply',
        },
      },
      {
        ...base,
        method: 'POST',
        ifMatch: '"v2"',
        key: 'rollback:' + operationId,
        contentType: 'application/json',
        body: {
          setting: 'staged_feature',
          operationId,
          value: false,
          phase: 'rollback',
        },
      },
    ]);
  });

  it('rejects credentials, malformed settings requests, and HTTP destinations before calling the target', async () => {
    let calls = 0;
    await withTarget(
      (_req, response) => {
        calls++;
        response.end();
      },
      async (url) => {
        const configured = runbook(url);
        await expect(
          readRunbookState(configured, () => undefined),
        ).rejects.toMatchObject({ code: 'unavailable' });
        await expect(
          readRunbookState(configured, () => 'Bearer x\r\nInjected: yes'),
        ).rejects.toMatchObject({ code: 'unavailable' });
        await expect(
          writeRunbookState(configured, credentials, {
            ...apply,
            value: false,
          }),
        ).rejects.toMatchObject({ code: 'invalid_write' });
        await expect(
          writeRunbookState(configured, credentials, {
            ...apply,
            revision: '*',
          }),
        ).rejects.toMatchObject({ code: 'invalid_write' });
        await expect(
          writeRunbookState(configured, credentials, {
            ...apply,
            revision: 'W/"weak"',
          }),
        ).rejects.toMatchObject({ code: 'invalid_write' });
        await expect(
          writeRunbookState(configured, credentials, {
            ...apply,
            command: 'rm fixture',
          } as RunbookWrite),
        ).rejects.toMatchObject({ code: 'invalid_write' });
        for (const endpoint of [
          'malformed',
          'http://example.test',
          'https://user:secret@example.test',
          'https://example.test/?token=extra',
          'https://example.test/#hash',
        ]) {
          await expect(
            readRunbookState({ ...configured, endpoint }, credentials),
          ).rejects.toMatchObject({ code: 'invalid_runbook' });
        }
        expect(calls).toBe(0);
      },
    );
  });

  it('does not follow redirects or trust malformed, oversized, or unrelated receipts', async () => {
    const calls: string[] = [];
    await withTarget(
      (request, response) => {
        const path = request.url ?? '';
        calls.push(path);
        if (path.startsWith('/redirect/')) {
          return response
            .writeHead(302, { location: '/sensitive-target' })
            .end();
        }
        if (path.startsWith('/denied/')) {
          return json(response, { privateError: 'secret' }, '"v1"', 403);
        }
        if (path.startsWith('/foreign/')) {
          return json(
            response,
            { value: true, operationId: 'other-run', status: 'applied' },
            '"v2"',
          );
        }
        if (path.startsWith('/malformed/')) {
          return json(response, { value: true, operationId }, '"v2"');
        }
        if (path.startsWith('/bad-revision/')) {
          return json(
            response,
            { value: true, operationId, status: 'applied' },
            'W/"weak"',
          );
        }
        response.writeHead(200, {
          'content-type': 'application/json',
          etag: '"v2"',
        });
        response.write('x'.repeat(8 * 1024));
        response.end('extra');
      },
      async (url) => {
        await expect(
          writeRunbookState(runbook(url + '/redirect'), credentials, apply),
        ).rejects.toMatchObject({ code: 'unknown' });
        await expect(
          writeRunbookState(runbook(url + '/denied'), credentials, apply),
        ).rejects.toMatchObject({ code: 'denied', message: 'denied' });
        await expect(
          writeRunbookState(runbook(url + '/foreign'), credentials, apply),
        ).rejects.toMatchObject({ code: 'unknown' });
        await expect(
          readRunbookState(runbook(url + '/malformed'), credentials),
        ).rejects.toMatchObject({ code: 'invalid_response' });
        await expect(
          writeRunbookState(runbook(url + '/bad-revision'), credentials, apply),
        ).rejects.toMatchObject({ code: 'unknown' });
        await expect(
          readRunbookState(runbook(url + '/oversized'), credentials),
        ).rejects.toMatchObject({ code: 'response_too_large' });
        await expect(
          writeRunbookState(runbook(url + '/oversized'), credentials, apply),
        ).rejects.toMatchObject({ code: 'unknown' });
      },
    );
    expect(calls).toHaveLength(7);
    expect(calls).not.toContain('/sensitive-target');
  });

  it('preserves upstream terminal failure and pending evidence for explicit reconciliation', async () => {
    await withTarget(
      (request, response) => {
        if (request.method === 'POST') {
          return json(
            response,
            { value: true, operationId, status: 'pending' },
            '"v2"',
            202,
          );
        }
        json(response, { value: true, operationId, status: 'failed' }, '"v2"');
      },
      async (url) => {
        const configured = runbook(url);
        await expect(
          writeRunbookState(configured, credentials, apply),
        ).resolves.toMatchObject({
          operationId,
          status: 'pending',
        });
        await expect(
          readRunbookState(configured, credentials),
        ).resolves.toEqual({
          operationId,
          status: 'failed',
          revision: '"v2"',
          value: true,
        });
      },
    );
  });
});
