import {
  BadGatewayException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { DeliveryDeploymentSmoke } from './delivery.types';

const DEPLOY_TIMEOUT_MS = 15_000;
const SMOKE_TIMEOUT_MS = 10_000;

export interface DeploymentRequest {
  deploymentId: string;
  requestId: string;
  environment: string;
  candidateDigest: string;
  specDigest: string;
  revision: string;
  commit?: string;
  previousDeploymentId?: string;
}

export interface DeploymentResult {
  status: 'deployed' | 'deploying' | 'failed' | 'timed_out';
  externalId?: string;
  url?: string;
  logUrl?: string;
  logs?: string[];
  candidateDigest?: string;
  error?: string;
}

export interface DeploymentRollbackResult {
  status: 'rolled_back' | 'failed';
  logs?: string[];
  url?: string;
  error?: string;
}

export interface DeliveryDeploymentProvider {
  readonly name: string;
  isConfigured(): boolean;
  getDefaultEnvironment?(): string;
  deploy(request: DeploymentRequest): Promise<DeploymentResult>;
  reconcile(request: DeploymentRequest): Promise<DeploymentResult>;
  smoke(request: {
    url: string;
    candidateDigest: string;
    deploymentId: string;
  }): Promise<DeliveryDeploymentSmoke>;
  rollback(request: {
    deploymentId: string;
    url?: string;
    candidateDigest: string;
  }): Promise<DeploymentRollbackResult>;
}

function safeHttpUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BadGatewayException('Deployment returned an invalid URL.');
  }
  if (
    (url.protocol !== 'https:' && url.protocol !== 'http:') ||
    url.username ||
    url.password
  ) {
    throw new BadGatewayException('Deployment returned an unsafe URL.');
  }
  return url.toString();
}

/**
 * 通用测试环境部署适配器：由外部测试环境服务接收幂等部署请求，返回访问地址；
 * 外部服务负责真正部署与回滚。未配置时 fail-closed，不会把候选标记为已部署。
 * 生产或目标环境可在不改状态机的前提下替换同接口 Provider。
 */
@Injectable()
export class HttpDeliveryDeploymentProvider implements DeliveryDeploymentProvider {
  readonly name = 'http-test-deployment';

  constructor(private readonly config: ConfigService) {}

  private settings() {
    return {
      url: this.config.get<string>('DELIVERY_DEPLOY_URL')?.trim() ?? '',
      token: this.config.get<string>('DELIVERY_DEPLOY_TOKEN')?.trim() ?? '',
      environment:
        this.config.get<string>('DELIVERY_TEST_ENVIRONMENT')?.trim() ?? 'test',
    };
  }

  isConfigured(): boolean {
    return Boolean(this.settings().url);
  }

  getDefaultEnvironment(): string {
    return this.settings().environment;
  }

  private async call(
    method: 'GET' | 'POST',
    url: string,
    body: unknown,
    timeoutMs: number,
  ): Promise<unknown> {
    const settings = this.settings();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        method,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          ...(settings.token
            ? { Authorization: `Bearer ${settings.token}` }
            : {}),
        },
        ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
        redirect: 'error',
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new BadGatewayException(
          `Test deployment service returned ${response.status}.`,
        );
      }
      return await response.json();
    } catch (error) {
      if (error instanceof BadGatewayException) throw error;
      if (controller.signal.aborted) {
        return { status: 'timed_out', error: 'deployment request timed out' };
      }
      throw new BadGatewayException('Test deployment service is unavailable.');
    } finally {
      clearTimeout(timer);
    }
  }

  private normalizeResult(value: unknown): DeploymentResult {
    if (!value || typeof value !== 'object') {
      throw new BadGatewayException('Test deployment returned invalid data.');
    }
    const raw = value as Record<string, unknown>;
    const status = raw.status;
    if (
      status !== 'deployed' &&
      status !== 'deploying' &&
      status !== 'failed' &&
      status !== 'timed_out'
    ) {
      throw new BadGatewayException('Test deployment returned invalid status.');
    }
    const url = typeof raw.url === 'string' ? safeHttpUrl(raw.url) : undefined;
    if (status === 'deployed' && !url) {
      throw new BadGatewayException(
        'Deployed test environment did not return an access URL.',
      );
    }
    return {
      status,
      ...(typeof raw.externalId === 'string'
        ? { externalId: raw.externalId }
        : {}),
      ...(url ? { url } : {}),
      ...(typeof raw.logUrl === 'string' && raw.logUrl
        ? { logUrl: safeHttpUrl(raw.logUrl) }
        : {}),
      ...(Array.isArray(raw.logs)
        ? {
            logs: raw.logs
              .filter((line): line is string => typeof line === 'string')
              .slice(-100)
              .map((line) => line.slice(0, 2_000)),
          }
        : {}),
      ...(typeof raw.candidateDigest === 'string'
        ? { candidateDigest: raw.candidateDigest }
        : {}),
      ...(typeof raw.error === 'string' ? { error: raw.error } : {}),
    };
  }

  async deploy(request: DeploymentRequest): Promise<DeploymentResult> {
    const settings = this.settings();
    if (!settings.url || !this.isConfigured()) {
      throw new ServiceUnavailableException(
        '测试环境部署适配器未配置（DELIVERY_DEPLOY_URL）。',
      );
    }
    const result = this.normalizeResult(
      await this.call('POST', settings.url, request, DEPLOY_TIMEOUT_MS),
    );
    if (
      result.candidateDigest &&
      result.candidateDigest !== request.candidateDigest
    ) {
      throw new BadGatewayException(
        'Test deployment returned a different candidate version.',
      );
    }
    return result;
  }

  async reconcile(request: DeploymentRequest): Promise<DeploymentResult> {
    const settings = this.settings();
    if (!settings.url) return { status: 'failed', error: 'not configured' };
    const url = new URL(settings.url);
    url.searchParams.set('deploymentId', request.deploymentId);
    url.searchParams.set('requestId', request.requestId);
    return this.normalizeResult(
      await this.call('GET', url.toString(), undefined, DEPLOY_TIMEOUT_MS),
    );
  }

  async smoke(request: {
    url: string;
    candidateDigest: string;
    deploymentId: string;
  }): Promise<DeliveryDeploymentSmoke> {
    const accessUrl = safeHttpUrl(request.url);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SMOKE_TIMEOUT_MS);
    try {
      const response = await fetch(accessUrl, {
        method: 'GET',
        headers: { Accept: 'text/html,application/json' },
        redirect: 'follow',
        signal: controller.signal,
      });
      const body = await response.text();
      const version = response.headers.get('x-delivery-candidate-digest');
      const versionMatch = Boolean(
        version &&
        version.toLowerCase() === request.candidateDigest.toLowerCase(),
      );
      const httpPassed = response.status >= 200 && response.status < 300;
      return {
        status: httpPassed && versionMatch ? 'passed' : 'failed',
        checkedAt: new Date().toISOString(),
        url: accessUrl,
        checks: [
          {
            name: 'http',
            status: httpPassed ? 'passed' : 'failed',
            output: `HTTP ${response.status}; ${body.slice(0, 200)}`,
          },
          {
            name: 'version',
            status: versionMatch ? 'passed' : 'failed',
            output: version
              ? `candidate=${version.slice(0, 80)}`
              : '响应缺少 x-delivery-candidate-digest，无法证明版本匹配。',
          },
        ],
      };
    } catch {
      return {
        status: 'failed',
        checkedAt: new Date().toISOString(),
        url: accessUrl,
        checks: [
          {
            name: 'http',
            status: 'failed',
            output: 'smoke request failed or timed out',
          },
        ],
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async rollback(request: {
    deploymentId: string;
    url?: string;
    candidateDigest: string;
  }): Promise<DeploymentRollbackResult> {
    const settings = this.settings();
    if (!settings.url) {
      throw new ServiceUnavailableException('测试环境部署适配器未配置。');
    }
    const result = await this.call(
      'POST',
      settings.url,
      { action: 'rollback', ...request },
      DEPLOY_TIMEOUT_MS,
    );
    if (!result || typeof result !== 'object') {
      throw new BadGatewayException('Rollback returned invalid data.');
    }
    const raw = result as Record<string, unknown>;
    const status = raw.status === 'rolled_back' ? 'rolled_back' : 'failed';
    return {
      status,
      ...(Array.isArray(raw.logs)
        ? {
            logs: raw.logs
              .filter((line): line is string => typeof line === 'string')
              .slice(-100)
              .map((line) => line.slice(0, 2_000)),
          }
        : {}),
      ...(typeof raw.url === 'string' ? { url: safeHttpUrl(raw.url) } : {}),
      ...(typeof raw.error === 'string' ? { error: raw.error } : {}),
    };
  }
}
