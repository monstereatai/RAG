import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export type ProductionGitProvider = 'github' | 'gitee' | 'gitlab';

export interface ProductionGitRepository {
  id: string;
  provider: ProductionGitProvider;
  name: string;
  fullName: string;
  description: string | null;
  webUrl: string;
  cloneUrl: string;
  defaultBranch: string;
  private: boolean;
}

export interface ProductionGitProviderStatus {
  provider: ProductionGitProvider;
  label: string;
  enabled: boolean;
}

const PROVIDERS: Array<{
  provider: ProductionGitProvider;
  label: string;
}> = [
  { provider: 'github', label: 'GitHub' },
  { provider: 'gitee', label: 'Gitee' },
  { provider: 'gitlab', label: 'GitLab' },
];
const REPOSITORIES_PER_PAGE = 100;
const MAX_REPOSITORY_PAGES = 20;

@Injectable()
export class ProductionGitProviderService {
  constructor(private readonly config: ConfigService) {}

  getProviders(): ProductionGitProviderStatus[] {
    return PROVIDERS.map(({ provider, label }) => ({
      provider,
      label,
      enabled: this.isEnabled(provider),
    }));
  }

  async listRepositories(
    provider: ProductionGitProvider,
  ): Promise<ProductionGitRepository[]> {
    const token = this.token(provider);
    if (!this.isEnabled(provider) || !token) {
      throw new ServiceUnavailableException(
        `${provider} integration is disabled or not configured.`,
      );
    }

    const repositories = new Map<string, ProductionGitRepository>();
    for (let page = 1; page <= MAX_REPOSITORY_PAGES + 1; page += 1) {
      const response = await this.request(
        this.repositoriesUrl(provider, page, token),
        provider,
        token,
      );
      if (!response.ok) {
        throw new BadGatewayException(
          `${provider} repository API returned ${response.status}.`,
        );
      }
      const payload: unknown = await response.json();
      if (!Array.isArray(payload)) {
        throw new BadGatewayException(
          `${provider} repository API returned an invalid response.`,
        );
      }

      if (page > MAX_REPOSITORY_PAGES) {
        if (payload.length) {
          throw new BadGatewayException(
            `${provider} repository list exceeds the ${MAX_REPOSITORY_PAGES}-page limit.`,
          );
        }
        return [...repositories.values()];
      }

      for (const value of payload) {
        const repository = this.normalizeRepository(provider, value);
        if (repository) repositories.set(repository.id, repository);
      }
      if (payload.length < REPOSITORIES_PER_PAGE) {
        return [...repositories.values()];
      }
    }
    throw new BadGatewayException(`${provider} repository pagination failed.`);
  }

  async resolveRepository(
    provider: ProductionGitProvider,
    repositoryId: string,
  ): Promise<ProductionGitRepository> {
    if (!/^[\w.-]{1,80}$/.test(repositoryId)) {
      throw new BadRequestException('repositoryId is invalid.');
    }
    const repository = (await this.listRepositories(provider)).find(
      (item) => item.id === repositoryId,
    );
    if (!repository) {
      throw new BadRequestException(
        'Repository is not available through the configured provider account.',
      );
    }
    return repository;
  }

  cloneEnvironment(
    repository: ProductionGitRepository,
  ): Record<string, string> {
    const token = this.token(repository.provider);
    if (!token) return {};
    const username =
      repository.provider === 'github'
        ? 'x-access-token'
        : repository.provider === 'gitee'
          ? (this.config.get<string>('GITEE_USERNAME')?.trim() ?? '')
          : 'oauth2';
    const authorization = Buffer.from(`${username}:${token}`).toString(
      'base64',
    );
    const origin = this.providerOrigin(repository.provider);
    const config = [
      [`http.${origin}/.extraHeader`, `Authorization: Basic ${authorization}`],
      ['http.followRedirects', 'false'],
      ['http.sslVerify', 'true'],
      ['http.sslCAInfo', ''],
      ['http.sslCAPath', ''],
      ['http.proxy', ''],
      [`http.${origin}/.proxy`, ''],
      [`http.${origin}/.sslVerify`, 'true'],
      [`http.${origin}/.sslCAInfo`, ''],
      [`http.${origin}/.sslCAPath`, ''],
    ] as const;
    const environment: Record<string, string> = {
      GIT_CONFIG_COUNT: String(config.length),
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_SSL_NO_VERIFY: '',
      GIT_SSL_CAINFO: '',
      GIT_SSL_CAPATH: '',
      HTTP_PROXY: '',
      HTTPS_PROXY: '',
      ALL_PROXY: '',
      http_proxy: '',
      https_proxy: '',
      all_proxy: '',
    };
    config.forEach(([key, value], index) => {
      environment[`GIT_CONFIG_KEY_${index}`] = key;
      environment[`GIT_CONFIG_VALUE_${index}`] = value;
    });
    return environment;
  }

  private providerOrigin(provider: ProductionGitProvider): string {
    if (provider === 'github') return 'https://github.com';
    if (provider === 'gitee') return 'https://gitee.com';
    const configured =
      this.config.get<string>('GITLAB_API_URL')?.trim() ||
      'https://gitlab.com/api/v4';
    const url = new URL(configured);
    if (url.protocol !== 'https:') {
      throw new ServiceUnavailableException('GITLAB_API_URL must use HTTPS.');
    }
    return url.origin;
  }

  private isEnabled(provider: ProductionGitProvider): boolean {
    if (provider === 'gitlab') {
      return (
        this.config.get<string>('GITLAB_ENABLED')?.trim().toLowerCase() ===
          'true' && Boolean(this.token(provider))
      );
    }
    if (provider === 'gitee') {
      return Boolean(
        this.token(provider) &&
        this.config.get<string>('GITEE_USERNAME')?.trim(),
      );
    }
    return Boolean(this.token(provider));
  }

  private token(provider: ProductionGitProvider): string | undefined {
    const key = {
      github: 'GITHUB_TOKEN',
      gitee: 'GITEE_ACCESS_TOKEN',
      gitlab: 'GITLAB_ACCESS_TOKEN',
    }[provider];
    return this.config.get<string>(key)?.trim() || undefined;
  }

  private repositoriesUrl(
    provider: ProductionGitProvider,
    page: number,
    token: string,
  ): string {
    if (provider === 'github') {
      return `https://api.github.com/user/repos?per_page=${REPOSITORIES_PER_PAGE}&page=${page}&sort=updated&direction=desc&type=all`;
    }
    if (provider === 'gitee') {
      const query = new URLSearchParams({
        access_token: token,
        per_page: String(REPOSITORIES_PER_PAGE),
        page: String(page),
        sort: 'updated',
        type: 'all',
      });
      return `https://gitee.com/api/v5/user/repos?${query}`;
    }
    const configured =
      this.config.get<string>('GITLAB_API_URL')?.trim() ||
      'https://gitlab.com/api/v4';
    const base = new URL(configured);
    if (base.protocol !== 'https:') {
      throw new ServiceUnavailableException('GITLAB_API_URL must use HTTPS.');
    }
    return `${base.toString().replace(/\/$/, '')}/projects?membership=true&simple=true&per_page=${REPOSITORIES_PER_PAGE}&page=${page}&order_by=last_activity_at&sort=desc`;
  }

  private async request(
    url: string,
    provider: ProductionGitProvider,
    token: string,
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const headers: Record<string, string> = {
        Accept:
          provider === 'github'
            ? 'application/vnd.github+json'
            : 'application/json',
      };
      if (provider !== 'gitee') {
        headers.Authorization = `Bearer ${token}`;
      }
      if (provider === 'github') {
        headers['X-GitHub-Api-Version'] = '2022-11-28';
      }
      return await fetch(url, { headers, signal: controller.signal });
    } catch {
      throw new BadGatewayException(
        `${provider} repository API is unavailable.`,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private normalizeRepository(
    provider: ProductionGitProvider,
    value: unknown,
  ): ProductionGitRepository | null {
    if (!value || typeof value !== 'object') return null;
    const record = value as Record<string, unknown>;
    const owner = record.owner as Record<string, unknown> | undefined;
    const fullName =
      typeof record.full_name === 'string'
        ? record.full_name
        : typeof record.path_with_namespace === 'string'
          ? record.path_with_namespace
          : '';
    const name =
      typeof record.name === 'string'
        ? record.name
        : typeof record.path === 'string'
          ? record.path
          : (fullName.split('/').at(-1) ?? '');
    const id =
      typeof record.id === 'number' || typeof record.id === 'string'
        ? String(record.id)
        : '';
    const defaultBranch =
      typeof record.default_branch === 'string' ? record.default_branch : '';
    const webUrl =
      typeof record.html_url === 'string'
        ? record.html_url
        : typeof record.web_url === 'string'
          ? record.web_url
          : '';
    const rawCloneUrl =
      [record.clone_url, record.http_url_to_repo, record.git_url]
        .map((url) => (typeof url === 'string' ? url.trim() : ''))
        .find(Boolean) ?? '';
    const cloneUrl = this.safeCloneUrl(provider, rawCloneUrl, fullName, owner);
    if (!id || !fullName || !name || !defaultBranch || !webUrl || !cloneUrl)
      return null;

    return {
      id,
      provider,
      name,
      fullName,
      description:
        typeof record.description === 'string' ? record.description : null,
      webUrl,
      cloneUrl,
      defaultBranch,
      private:
        record.private === true ||
        record.visibility === 'private' ||
        record.public === 0,
    };
  }

  private safeCloneUrl(
    provider: ProductionGitProvider,
    rawCloneUrl: string,
    fullName: string,
    owner?: Record<string, unknown>,
  ): string | null {
    let candidate = rawCloneUrl;
    if (!candidate && provider === 'gitee') {
      const ownerPath =
        typeof owner?.path === 'string'
          ? owner.path
          : typeof owner?.login === 'string'
            ? owner.login
            : '';
      const repoPath = fullName || ownerPath;
      if (repoPath) candidate = `https://gitee.com/${repoPath}.git`;
    }
    try {
      const url = new URL(candidate);
      if (url.protocol !== 'https:' || url.username || url.password)
        return null;
      if (url.origin !== this.providerOrigin(provider)) return null;
      url.search = '';
      url.hash = '';
      return url.toString();
    } catch {
      return null;
    }
  }
}
