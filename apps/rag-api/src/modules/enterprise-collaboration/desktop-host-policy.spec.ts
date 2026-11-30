import {
  DEFAULT_OFFLINE_CACHE,
  assertCommandAllowed,
  assertDeepLinkTarget,
  assertGitAction,
  assertIpcAllowed,
  assertOfflineMutation,
  assertPathWithinGrant,
  classifyDesktopTask,
  selectExecEnvironment,
  type DirectoryGrant,
} from './desktop-host-policy';

const grant = (overrides: Partial<DirectoryGrant> = {}): DirectoryGrant => ({
  grantId: 'g1',
  userId: 'u1',
  rootPath: '/Users/me/project',
  mode: 'readwrite',
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  ...overrides,
});

describe('desktop-host-policy (N02–N08 contracts)', () => {
  it('allows only whitelisted IPC channels', () => {
    expect(() => assertIpcAllowed('fs.read')).not.toThrow();
    expect(() => assertIpcAllowed('fs.delete')).toThrow(/ipc_channel_denied/);
  });

  it('enforces grant expiry, revoke, and path escape', () => {
    expect(() =>
      assertPathWithinGrant(grant(), '/Users/me/project/src/a.ts'),
    ).not.toThrow();
    expect(() =>
      assertPathWithinGrant(grant({ revoked: true }), '/Users/me/project'),
    ).toThrow(/grant_revoked/);
    expect(() =>
      assertPathWithinGrant(
        grant({ expiresAt: new Date(Date.now() - 1000).toISOString() }),
        '/Users/me/project',
      ),
    ).toThrow(/grant_expired/);
    expect(() =>
      assertPathWithinGrant(grant(), '/Users/other/secret'),
    ).toThrow(/path_escape/);
    expect(() =>
      assertPathWithinGrant(grant({ rootPath: '/' }), '/etc/passwd'),
    ).toThrow(/system_path_denied/);
  });

  it('routes high-risk or sensitive work to remote sandbox', () => {
    expect(
      selectExecEnvironment({
        risk: 'high',
        dataSensitive: false,
        sandboxAvailable: true,
      }),
    ).toBe('remote_sandbox');
    expect(() =>
      selectExecEnvironment({
        risk: 'high',
        dataSensitive: false,
        sandboxAvailable: false,
      }),
    ).toThrow(/sandbox_required_unavailable/);
    expect(
      selectExecEnvironment({
        risk: 'low',
        dataSensitive: false,
        sandboxAvailable: true,
      }),
    ).toBe('local');
  });

  it('whitelists command binaries and gates git write/push', () => {
    expect(() => assertCommandAllowed('git status', ['git'])).not.toThrow();
    expect(() => assertCommandAllowed('rm -rf /', ['git'])).toThrow(
      /command_not_whitelisted/,
    );

    expect(() =>
      assertGitAction({
        action: 'status',
        grant: grant({ mode: 'read' }),
        userApproved: false,
        remotePushAuthorized: false,
        hasConflicts: false,
      }),
    ).not.toThrow();

    expect(() =>
      assertGitAction({
        action: 'apply',
        grant: grant({ mode: 'read' }),
        userApproved: true,
        remotePushAuthorized: false,
        hasConflicts: false,
      }),
    ).toThrow(/git_write_denied/);

    expect(() =>
      assertGitAction({
        action: 'push',
        grant: grant(),
        userApproved: true,
        remotePushAuthorized: false,
        hasConflicts: false,
      }),
    ).toThrow(/git_push_denied/);
  });

  it('classifies quit recovery and blocks offline fake remote success', () => {
    expect(classifyDesktopTask('server_long_running').continuesAfterQuit).toBe(
      true,
    );
    expect(classifyDesktopTask('local_process').continuesAfterQuit).toBe(false);
    expect(DEFAULT_OFFLINE_CACHE.allowSecrets).toBe(false);
    expect(() =>
      assertOfflineMutation({ online: false, pretendsRemoteSuccess: true }),
    ).toThrow(/offline_remote_success_forbidden/);
  });

  it('gates deep links by host, login, and resource auth', () => {
    expect(() =>
      assertDeepLinkTarget({
        url: 'https://app.example/project/1',
        loggedIn: true,
        resourceAuthorized: true,
        allowedHosts: ['app.example'],
      }),
    ).not.toThrow();
    expect(() =>
      assertDeepLinkTarget({
        url: 'https://evil.example/x',
        loggedIn: true,
        resourceAuthorized: true,
        allowedHosts: ['app.example'],
      }),
    ).toThrow(/deeplink_host_denied/);
  });
});
