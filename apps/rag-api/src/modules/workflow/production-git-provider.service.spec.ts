import { ProductionGitProviderService } from './production-git-provider.service';

describe('ProductionGitProviderService', () => {
  const values: Record<string, string> = {};
  let service: ProductionGitProviderService;

  beforeEach(() => {
    for (const key of Object.keys(values)) delete values[key];
    service = new ProductionGitProviderService({
      get: jest.fn((key: string) => values[key]),
    } as never);
    jest.restoreAllMocks();
  });

  it('keeps GitLab disabled by default and reports token-backed providers', () => {
    values.GITHUB_TOKEN = 'github-token';
    values.GITEE_ACCESS_TOKEN = 'gitee-token';
    values.GITEE_USERNAME = 'gitee-user';
    values.GITLAB_ACCESS_TOKEN = 'gitlab-token';

    expect(service.getProviders()).toEqual([
      { provider: 'github', label: 'GitHub', enabled: true },
      { provider: 'gitee', label: 'Gitee', enabled: true },
      { provider: 'gitlab', label: 'GitLab', enabled: false },
    ]);
  });

  it('normalizes GitHub repositories and uses server-side bearer auth', async () => {
    values.GITHUB_TOKEN = 'secret-token';
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            id: 42,
            name: 'web',
            full_name: 'team/web',
            description: 'Admin UI',
            html_url: 'https://github.com/team/web',
            clone_url: 'https://github.com/team/web.git',
            default_branch: 'main',
            private: true,
          },
          {
            id: 43,
            name: 'unsafe',
            full_name: 'team/unsafe',
            html_url: 'https://github.com/team/unsafe',
            clone_url: 'https://attacker.invalid/team/unsafe.git',
            default_branch: 'main',
            private: false,
          },
          {
            id: 44,
            name: 'unexpected-port',
            full_name: 'team/unexpected-port',
            html_url: 'https://github.com/team/unexpected-port',
            clone_url: 'https://github.com:8443/team/unexpected-port.git',
            default_branch: 'main',
            private: false,
          },
        ]),
        { status: 200 },
      ),
    );

    await expect(service.listRepositories('github')).resolves.toEqual([
      {
        id: '42',
        provider: 'github',
        name: 'web',
        fullName: 'team/web',
        description: 'Admin UI',
        webUrl: 'https://github.com/team/web',
        cloneUrl: 'https://github.com/team/web.git',
        defaultBranch: 'main',
        private: true,
      },
    ]);
    const [requestUrl, requestOptions] = fetchMock.mock.calls[0] ?? [];
    expect(requestUrl).toContain('/user/repos?');
    expect(new Headers(requestOptions?.headers).get('Authorization')).toBe(
      'Bearer secret-token',
    );
  });

  it('loads repository pages and merges duplicate IDs', async () => {
    values.GITHUB_TOKEN = 'github-token';
    const firstPage = Array.from({ length: 100 }, (_, index) => ({
      id: index + 1,
      name: `repo-${index + 1}`,
      full_name: `team/repo-${index + 1}`,
      html_url: `https://github.com/team/repo-${index + 1}`,
      clone_url: `https://github.com/team/repo-${index + 1}.git`,
      default_branch: 'main',
      private: false,
    }));
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockImplementation((input) => {
        const requestUrl =
          input instanceof Request ? input.url : input.toString();
        const page = new URL(requestUrl).searchParams.get('page');
        return Promise.resolve(
          new Response(
            JSON.stringify(
              page === '1'
                ? firstPage
                : [
                    firstPage[0],
                    {
                      id: 101,
                      name: 'repo-101',
                      full_name: 'team/repo-101',
                      html_url: 'https://github.com/team/repo-101',
                      clone_url: 'https://github.com/team/repo-101.git',
                      default_branch: 'main',
                      private: false,
                    },
                  ],
            ),
            { status: 200 },
          ),
        );
      });

    const repositories = await service.listRepositories('github');

    expect(repositories).toHaveLength(101);
    expect(repositories.filter(({ id }) => id === '1')).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondRequest = fetchMock.mock.calls[1]?.[0];
    expect(
      secondRequest instanceof Request
        ? secondRequest.url
        : secondRequest?.toString(),
    ).toContain('page=2');
  });

  it('uses Gitee API token authentication without sending it in a header', async () => {
    values.GITEE_ACCESS_TOKEN = 'gitee-token';
    values.GITEE_USERNAME = 'gitee-user';
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response('[]', { status: 200 }));

    await expect(service.listRepositories('gitee')).resolves.toEqual([]);

    const [requestUrl, requestOptions] = fetchMock.mock.calls[0] ?? [];
    const url = new URL(
      requestUrl instanceof Request ? requestUrl.url : requestUrl.toString(),
    );
    expect(url.pathname).toBe('/api/v5/user/repos');
    expect(url.searchParams.get('access_token')).toBe('gitee-token');
    expect(url.searchParams.get('per_page')).toBe('100');
    expect(new Headers(requestOptions?.headers).has('Authorization')).toBe(
      false,
    );
  });

  it('fails clearly when repository pagination reaches its safety limit', async () => {
    values.GITHUB_TOKEN = 'github-token';
    const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify(Array(100).fill(null)), {
          status: 200,
        }),
      ),
    );

    await expect(service.listRepositories('github')).rejects.toThrow(
      'repository list exceeds the 20-page limit.',
    );
    expect(fetchMock).toHaveBeenCalledTimes(21);
  });

  it('accepts exactly twenty full repository pages', async () => {
    values.GITHUB_TOKEN = 'github-token';
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockImplementation((input) => {
        const requestUrl =
          input instanceof Request ? input.url : input.toString();
        const page = Number(new URL(requestUrl).searchParams.get('page'));
        const repositories =
          page <= 20
            ? Array.from({ length: 100 }, (_, index) => ({
                id: (page - 1) * 100 + index + 1,
                name: `repo-${(page - 1) * 100 + index + 1}`,
                full_name: `team/repo-${(page - 1) * 100 + index + 1}`,
                html_url: `https://github.com/team/repo-${
                  (page - 1) * 100 + index + 1
                }`,
                clone_url: `https://github.com/team/repo-${
                  (page - 1) * 100 + index + 1
                }.git`,
                default_branch: 'main',
                private: false,
              }))
            : [];
        return Promise.resolve(
          new Response(JSON.stringify(repositories), { status: 200 }),
        );
      });

    await expect(service.listRepositories('github')).resolves.toHaveLength(
      2000,
    );
    expect(fetchMock).toHaveBeenCalledTimes(21);
  });

  it('limits clone authorization to the provider origin and disables redirects', () => {
    values.GITHUB_TOKEN = 'secret-token';
    const env = service.cloneEnvironment({
      id: '42',
      provider: 'github',
      name: 'web',
      fullName: 'team/web',
      description: null,
      webUrl: 'https://github.com/team/web',
      cloneUrl: 'https://github.com/team/web.git',
      defaultBranch: 'main',
      private: true,
    });

    expect(env).toMatchObject({
      GIT_CONFIG_COUNT: '10',
      GIT_CONFIG_KEY_0: 'http.https://github.com/.extraHeader',
      GIT_CONFIG_KEY_1: 'http.followRedirects',
      GIT_CONFIG_KEY_5: 'http.proxy',
      GIT_CONFIG_KEY_6: 'http.https://github.com/.proxy',
      GIT_CONFIG_KEY_7: 'http.https://github.com/.sslVerify',
      GIT_CONFIG_KEY_8: 'http.https://github.com/.sslCAInfo',
      GIT_CONFIG_KEY_9: 'http.https://github.com/.sslCAPath',
      GIT_CONFIG_VALUE_1: 'false',
      GIT_CONFIG_VALUE_2: 'true',
      GIT_CONFIG_VALUE_5: '',
      GIT_CONFIG_VALUE_6: '',
      GIT_CONFIG_VALUE_7: 'true',
      GIT_CONFIG_VALUE_8: '',
      GIT_CONFIG_VALUE_9: '',
      GIT_SSL_NO_VERIFY: '',
      GIT_SSL_CAINFO: '',
      GIT_SSL_CAPATH: '',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      HTTP_PROXY: '',
      HTTPS_PROXY: '',
    });
    expect(env.GIT_CONFIG_VALUE_0).toContain(
      Buffer.from('x-access-token:secret-token').toString('base64'),
    );
    expect(env.GIT_CONFIG_VALUE_0).not.toContain('secret-token');
  });

  it('enables GitLab only when explicitly enabled and configured', async () => {
    values.GITLAB_ENABLED = 'true';
    values.GITLAB_ACCESS_TOKEN = 'gitlab-token';
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            id: 7,
            name: 'service',
            path_with_namespace: 'team/service',
            web_url: 'https://gitlab.com/team/service',
            http_url_to_repo: 'https://gitlab.com/team/service.git',
            default_branch: 'main',
            visibility: 'private',
          },
        ]),
        { status: 200 },
      ),
    );

    await expect(service.listRepositories('gitlab')).resolves.toMatchObject([
      { id: '7', provider: 'gitlab', fullName: 'team/service', private: true },
    ]);
    const [requestUrl, requestOptions] = fetchMock.mock.calls[0] ?? [];
    expect(requestUrl).toContain('https://gitlab.com/api/v4/projects?');
    expect(new Headers(requestOptions?.headers).get('Authorization')).toBe(
      'Bearer gitlab-token',
    );
  });

  it('creates a GitHub PR idempotently and maps an existing open PR', async () => {
    values.GITHUB_TOKEN = 'secret-token';
    const repository = {
      id: '42',
      provider: 'github' as const,
      name: 'web',
      fullName: 'team/web',
      description: null,
      webUrl: 'https://github.com/team/web',
      cloneUrl: 'https://github.com/team/web.git',
      defaultBranch: 'main',
      private: true,
    };
    const created = {
      number: 7,
      html_url: 'https://github.com/team/web/pull/7',
      state: 'open',
      merged: false,
      mergeable: true,
      head: { ref: 'codex/delivery-thread-1-a1', sha: 'd'.repeat(40) },
      base: { ref: 'main' },
      updated_at: '2026-12-17T00:00:00Z',
    };
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(new Response('[]', { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify(created), { status: 201 }),
      );
    const pr = await service.createPullRequest({
      repository,
      headBranch: 'codex/delivery-thread-1-a1',
      baseBranch: 'main',
      title: 'Delivery candidate',
      body: 'Spec digest',
    });
    expect(pr).toMatchObject({
      provider: 'github',
      number: 7,
      url: 'https://github.com/team/web/pull/7',
      state: 'open',
      merged: false,
      mergeable: true,
      conflict: false,
      headSha: 'd'.repeat(40),
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [listUrl] = fetchMock.mock.calls[0] ?? [];
    expect(String(listUrl)).toContain(
      'head=team%3Acodex%2Fdelivery-thread-1-a1',
    );
    const [postUrl, postOptions] = fetchMock.mock.calls[1] ?? [];
    expect(String(postUrl)).toBe('https://api.github.com/repos/team/web/pulls');
    expect(postOptions?.method).toBe('POST');
    expect(JSON.parse(String(postOptions?.body))).toMatchObject({
      head: 'codex/delivery-thread-1-a1',
      base: 'main',
    });

    jest.restoreAllMocks();
    const existingMock = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify([created]), { status: 200 }),
      );
    const again = await service.createPullRequest({
      repository,
      headBranch: 'codex/delivery-thread-1-a1',
      baseBranch: 'main',
      title: 'Delivery candidate',
      body: 'Spec digest',
    });
    expect(again.number).toBe(7);
    expect(existingMock).toHaveBeenCalledTimes(1);
  });

  it('detects GitLab merge conflicts and validates refreshed MR state', async () => {
    values.GITLAB_ACCESS_TOKEN = 'gitlab-token';
    values.GITLAB_ENABLED = 'true';
    const repository = {
      id: '42',
      provider: 'gitlab' as const,
      name: 'web',
      fullName: 'team/web',
      description: null,
      webUrl: 'https://gitlab.com/team/web',
      cloneUrl: 'https://gitlab.com/team/web.git',
      defaultBranch: 'main',
      private: true,
    };
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          iid: 9,
          web_url: 'https://gitlab.com/team/web/-/merge_requests/9',
          state: 'opened',
          has_conflicts: true,
          source_branch: 'codex/delivery-thread-1-a1',
          target_branch: 'main',
        }),
        { status: 200 },
      ),
    );
    const pr = await service.refreshPullRequest(repository, 9, {
      headBranch: 'codex/delivery-thread-1-a1',
      baseBranch: 'main',
    });
    expect(pr).toMatchObject({
      provider: 'gitlab',
      number: 9,
      conflict: true,
      mergeable: false,
      state: 'open',
    });
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      '/projects/42/merge_requests/9',
    );
  });
});
