import {
  BadGatewayException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  type CiCallbackPayload,
  type CiTriggerRequest,
  type CiTriggerResult,
  validateCiCallbackPayload,
  verifyCiSignature,
} from './ci';

const CI_TIMEOUT_MS = 10_000;

/**
 * 独立 CI Provider 的最小可插拔适配。当前实现优先面向 Jenkins：
 * trigger 只创建构建（不执行候选代码），结果必须由带 HMAC 的签名回调收口。
 * 未配置时 fail-closed，本地检查不能替代独立 CI。
 */
@Injectable()
export class DeliveryCiService {
  readonly name = 'jenkins';

  constructor(private readonly config: ConfigService) {}

  isConfigured(): boolean {
    const settings = this.settings();
    return Boolean(
      settings.url &&
      settings.job &&
      settings.user &&
      settings.token &&
      settings.secret,
    );
  }

  private settings() {
    return {
      url: this.config.get<string>('JENKINS_URL')?.trim() ?? '',
      job: this.config.get<string>('JENKINS_JOB')?.trim() ?? '',
      user: this.config.get<string>('JENKINS_USER')?.trim() ?? '',
      token: this.config.get<string>('JENKINS_API_TOKEN')?.trim() ?? '',
      secret: this.config.get<string>('CI_WEBHOOK_SECRET')?.trim() ?? '',
      callbackUrl: this.config.get<string>('CI_CALLBACK_URL')?.trim() ?? '',
    };
  }

  async trigger(request: CiTriggerRequest): Promise<CiTriggerResult> {
    const settings = this.settings();
    if (!this.isConfigured()) {
      throw new ServiceUnavailableException(
        '独立 CI（Jenkins）未配置，不能进入人工审核。',
      );
    }
    let url: URL;
    try {
      url = new URL(settings.url);
    } catch {
      throw new ServiceUnavailableException('JENKINS_URL is invalid.');
    }
    if (
      (url.protocol !== 'https:' && url.protocol !== 'http:') ||
      url.username ||
      url.password
    ) {
      throw new ServiceUnavailableException('JENKINS_URL is not allowed.');
    }
    const jobPath = settings.job
      .split('/')
      .filter(Boolean)
      .map((part) => encodeURIComponent(part))
      .join('/job/');
    const triggerUrl = new URL(
      `${url.toString().replace(/\/$/, '')}/job/${jobPath}/buildWithParameters`,
    );
    const body = new URLSearchParams({
      DELIVERY_THREAD_ID: request.threadId,
      DELIVERY_SPEC_DIGEST: request.specDigest,
      DELIVERY_CANDIDATE_DIGEST: request.candidateDigest,
      DELIVERY_COMMIT: request.commit ?? '',
      DELIVERY_BRANCH: request.branch ?? '',
      DELIVERY_BASE_COMMIT: request.baseCommit ?? '',
      DELIVERY_ENVIRONMENT: request.environment,
      DELIVERY_CHECK_BATCH_ID: request.batchId,
      DELIVERY_REQUIRED_CHECKS: request.requiredChecks.join(','),
      ...(settings.callbackUrl
        ? { DELIVERY_CALLBACK_URL: settings.callbackUrl }
        : {}),
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CI_TIMEOUT_MS);
    try {
      const response = await fetch(triggerUrl, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(
            `${settings.user}:${settings.token}`,
          ).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body,
        redirect: 'manual',
        signal: controller.signal,
      });
      if (![200, 201, 202, 302, 303].includes(response.status)) {
        throw new BadGatewayException(
          `Jenkins CI trigger returned ${response.status}.`,
        );
      }
      const location = response.headers.get('location') ?? '';
      const queueId = location.match(/\/queue\/item\/(\d+)/)?.[1];
      const externalRunId = queueId
        ? `jenkins-queue-${queueId}`
        : `jenkins-${Date.now()}`;
      const externalUrl = location
        ? new URL(location, triggerUrl).toString()
        : `${url.toString().replace(/\/$/, '')}/job/${jobPath}/`;
      return { status: 'running', externalRunId, externalUrl };
    } catch (error) {
      if (
        error instanceof BadGatewayException ||
        error instanceof ServiceUnavailableException
      ) {
        throw error;
      }
      throw new BadGatewayException(
        'Jenkins CI is unavailable; candidate was not sent for independent verification.',
      );
    } finally {
      clearTimeout(timer);
    }
  }

  verifyCallback(signature: string | undefined, payload: unknown): boolean {
    return verifyCiSignature(this.settings().secret, payload, signature);
  }

  parseCallback(payload: unknown): CiCallbackPayload {
    return validateCiCallbackPayload(payload);
  }

  assertCallback(signature: string | undefined, payload: unknown): void {
    if (!this.verifyCallback(signature, payload)) {
      throw new ForbiddenException('CI callback signature is invalid.');
    }
  }

  getCallbackUrl(): string {
    return this.settings().callbackUrl;
  }
}
