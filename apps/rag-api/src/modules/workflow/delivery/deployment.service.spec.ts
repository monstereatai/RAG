import { createServer, type Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { HttpDeliveryDeploymentProvider } from './deployment.service';

const DEPLOY_REQUEST = {
  deploymentId: 'deploy-1',
  requestId: 'req-1',
  environment: 'test',
  candidateDigest: 'a'.repeat(64),
  specDigest: 's'.repeat(64),
  revision: 'r'.repeat(64),
  commit: 'b'.repeat(40),
};

describe('HttpDeliveryDeploymentProvider', () => {
  let server: Server;
  let baseUrl: string;
  let lastBody: Record<string, unknown> = {};
  let versionHeader: string | null = 'a'.repeat(64);
  let deployResponse: Record<string, unknown> = {};

  beforeAll(async () => {
    server = createServer((request, response) => {
      const url = new URL(request.url ?? '/', baseUrl);
      let body = '';
      request.on('data', (chunk) => (body += chunk));
      request.on('end', () => {
        if (request.method === 'GET' && !url.searchParams.has('deploymentId')) {
          response.writeHead(200, {
            'content-type': 'text/html',
            ...(versionHeader
              ? { 'x-delivery-candidate-digest': versionHeader }
              : {}),
          });
          response.end('<html>preview ok</html>');
          return;
        }
        response.setHeader('content-type', 'application/json');
        if (request.method === 'GET') {
          response.end(
            JSON.stringify({
              status: 'deployed',
              externalId: 'ext-1',
              url: `${baseUrl}/preview`,
              candidateDigest: 'a'.repeat(64),
            }),
          );
          return;
        }
        lastBody = JSON.parse(body) as Record<string, unknown>;
        if (lastBody.action === 'rollback') {
          response.end(
            JSON.stringify({ status: 'rolled_back', logs: ['reverted'] }),
          );
          return;
        }
        response.end(
          JSON.stringify({
            status: 'deployed',
            externalId: 'ext-1',
            url: `${baseUrl}/preview`,
            logUrl: `${baseUrl}/logs/1`,
            logs: ['deployed'],
            candidateDigest: 'a'.repeat(64),
            ...deployResponse,
          }),
        );
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });

  beforeEach(() => {
    versionHeader = 'a'.repeat(64);
    deployResponse = {};
    lastBody = {};
  });

  function provider() {
    return new HttpDeliveryDeploymentProvider({
      get: (key: string) =>
        key === 'DELIVERY_DEPLOY_URL' ? `${baseUrl}/deploy` : undefined,
    } as never);
  }

  it('deploys, checks smoke version/HTTP and reconciles and rolls back over HTTP', async () => {
    const adapter = provider();
    expect(adapter.isConfigured()).toBe(true);
    const result = await adapter.deploy(DEPLOY_REQUEST);
    expect(result).toMatchObject({
      status: 'deployed',
      url: `${baseUrl}/preview`,
      externalId: 'ext-1',
    });
    expect(lastBody).toMatchObject({
      deploymentId: 'deploy-1',
      candidateDigest: 'a'.repeat(64),
      commit: 'b'.repeat(40),
    });
    await expect(
      adapter.smoke({
        url: `${baseUrl}/preview`,
        candidateDigest: 'a'.repeat(64),
        deploymentId: 'deploy-1',
      }),
    ).resolves.toMatchObject({ status: 'passed' });
    await expect(adapter.reconcile(DEPLOY_REQUEST)).resolves.toMatchObject({
      status: 'deployed',
    });
    await expect(
      adapter.rollback({
        deploymentId: 'deploy-1',
        url: `${baseUrl}/preview`,
        candidateDigest: 'a'.repeat(64),
      }),
    ).resolves.toMatchObject({ status: 'rolled_back' });
    expect(lastBody.action).toBe('rollback');
  });

  it('fails smoke when version header is missing or mismatched and rejects a different candidate', async () => {
    versionHeader = 'f'.repeat(64);
    const adapter = provider();
    await expect(
      adapter.smoke({
        url: `${baseUrl}/preview`,
        candidateDigest: 'a'.repeat(64),
        deploymentId: 'deploy-1',
      }),
    ).resolves.toMatchObject({ status: 'failed' });
    versionHeader = null;
    await expect(
      adapter.smoke({
        url: `${baseUrl}/preview`,
        candidateDigest: 'a'.repeat(64),
        deploymentId: 'deploy-1',
      }),
    ).resolves.toMatchObject({ status: 'failed' });
    deployResponse = { candidateDigest: 'f'.repeat(64) };
    await expect(adapter.deploy(DEPLOY_REQUEST)).rejects.toThrow(
      'different candidate version',
    );
  });
});
