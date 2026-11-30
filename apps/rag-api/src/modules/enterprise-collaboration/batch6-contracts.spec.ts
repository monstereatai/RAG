import {
  assertSurfaceAccess,
  rewriteLegacyDeepLink,
} from './app-boundary';
import {
  enterFocusMode,
  exitFocusMode,
  rememberRecentFile,
  switchTaskTab,
  upsertTaskTab,
} from './desktop-interaction-state';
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
} from './desktop-host-policy';
import {
  assertDatasetReady,
  combineJudgeAndDeterministic,
  scoreDeterministic,
} from './eval-dataset-governance';
import {
  assertMetricLabelsSafe,
  authorizeOpsBoard,
  computeSuccessRate,
} from './observability-board-policy';
import {
  assertBaselineComplete,
  comparePerf,
} from './perf-baseline';
import {
  buildDefaultJourney,
  classifyLiveStep,
  summarizeJourney,
} from './e2e-journey-contract';
import {
  assertPurgeAuthorized,
  planPurge,
} from './data-retention-policy';
import {
  summarizeReleaseGate,
} from './release-quality-gate';

describe('Batch6 A06/B19/N02–N08/O11–O17 contracts', () => {
  it('A06 denies employee governance routes and rewrites legacy links', () => {
    expect(
      assertSurfaceAccess({ path: '/agent-ops', roles: ['employee'] }),
    ).toMatchObject({ allowed: false, reason: 'role_denied' });
    expect(
      assertSurfaceAccess({
        path: '/debug/authz',
        roles: ['tenant_admin'],
      }).allowed,
    ).toBe(true);
    expect(rewriteLegacyDeepLink('/chat')).toBe('/qa-ops');
  });

  it('B19 restores focus layout and isolates tab scopes', () => {
    let state = {
      focusMode: false,
      tabs: [],
      recentFileIds: [],
    };
    const layout = {
      workspaceCollapsed: false,
      panelWidths: [240, 480, 320],
      focusedPane: 'chat' as const,
    };
    state = enterFocusMode(state, layout);
    const exited = exitFocusMode(state);
    expect(exited.restore?.panelWidths).toEqual([240, 480, 320]);
    state = upsertTaskTab(exited.state, {
      tabId: 't1',
      scopeId: 's1',
      openFileIds: ['f1'],
      layout,
    });
    state = upsertTaskTab(state, {
      tabId: 't2',
      scopeId: 's2',
      openFileIds: ['f2'],
      layout: { ...layout, focusedPane: 'workspace' },
    });
    state = switchTaskTab(state, 't1');
    expect(state.activeTabId).toBe('t1');
    expect(state.tabs.find((t) => t.tabId === 't2')?.scopeId).toBe('s2');
    state = rememberRecentFile(state, 'f9');
    expect(state.recentFileIds[0]).toBe('f9');
  });

  it('N02–N08 enforce IPC, grants, exec, git, offline and deeplink rules', () => {
    expect(() => assertIpcAllowed('fs.deleteAll')).toThrow('ipc_channel_denied');
    assertIpcAllowed('fs.read');
    const grant = {
      grantId: 'g1',
      userId: 'u1',
      rootPath: '/Users/me/proj',
      mode: 'readwrite' as const,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    expect(() =>
      assertPathWithinGrant(grant, '/Users/me/other/secret'),
    ).toThrow('path_escape');
    assertPathWithinGrant(grant, '/Users/me/proj/src/a.ts');
    expect(
      selectExecEnvironment({
        risk: 'high',
        dataSensitive: true,
        sandboxAvailable: true,
      }),
    ).toBe('remote_sandbox');
    expect(() => assertCommandAllowed('rm -rf /', ['node', 'git'])).toThrow(
      'command_not_whitelisted',
    );
    assertGitAction({
      action: 'status',
      grant,
      userApproved: false,
      remotePushAuthorized: false,
      hasConflicts: false,
    });
    expect(() =>
      assertGitAction({
        action: 'push',
        grant,
        userApproved: true,
        remotePushAuthorized: false,
        hasConflicts: false,
      }),
    ).toThrow('git_push_denied');
    expect(classifyDesktopTask('local_process').continuesAfterQuit).toBe(false);
    expect(DEFAULT_OFFLINE_CACHE.allowSecrets).toBe(false);
    expect(() =>
      assertOfflineMutation({ online: false, pretendsRemoteSuccess: true }),
    ).toThrow('offline_remote_success_forbidden');
    expect(() =>
      assertDeepLinkTarget({
        url: 'https://evil.example/x',
        loggedIn: true,
        resourceAuthorized: true,
        allowedHosts: ['app.example'],
      }),
    ).toThrow('deeplink_host_denied');
  });

  it('O11/O12 dataset gates and deterministic scores beat judge', () => {
    expect(() =>
      assertDatasetReady({
        datasetId: 'd1',
        version: '1',
        source: 'eval/',
        desensitized: true,
        sampleCount: 3,
        domains: ['ecommerce'],
      }),
    ).toThrow('dataset_unreviewed');
    assertDatasetReady({
      datasetId: 'd1',
      version: '1',
      source: 'eval/',
      reviewedBy: 'alice',
      reviewedAt: '2026-11-30',
      desensitized: true,
      sampleCount: 3,
      domains: ['ecommerce'],
    });
    expect(
      scoreDeterministic(
        { sampleId: 's1', domain: 'data_sql', expectNumeric: 10, tolerance: 0.1 },
        { numeric: 10.05 },
      ).pass,
    ).toBe(true);
    expect(
      combineJudgeAndDeterministic({
        deterministicPass: false,
        judgeScore: 0.99,
      }).reason,
    ).toBe('deterministic_failure_blocks_judge');
  });

  it('O13–O17 cover ops board, perf, e2e, retention, release gate', () => {
    expect(() =>
      assertMetricLabelsSafe({ email: 'a@b.c' }),
    ).toThrow(/pii_label_forbidden/);
    authorizeOpsBoard({
      roles: ['ops_viewer'],
      tenantId: 't1',
      metricTenantId: 't1',
    });
    expect(computeSuccessRate(8, 2)).toBe(0.8);

    const before = {
      scenario: 'long-chat',
      requests: 100,
      p50Ms: 120,
      p95Ms: 400,
      throughputRps: 20,
      recordedAt: '2026-11-30T00:00:00Z',
      environment: 'local',
    };
    assertBaselineComplete(before);
    expect(
      comparePerf(before, { ...before, p95Ms: 350, throughputRps: 22 }).improved,
    ).toBe(true);

    const journey = buildDefaultJourney('live_im');
    expect(journey.requiresLiveCredentials).toBe(true);
    expect(
      classifyLiveStep({
        mode: 'live_im',
        credentialsPresent: false,
        mockPassed: true,
      }).blocker,
    ).toBe('live_credentials_missing');
    expect(
      summarizeJourney([
        { step: 'approval', passed: true, evidence: 'mock' },
        { step: 'task_recover', passed: false, blocker: 'offline' },
      ]).blocked,
    ).toBe(true);

    const plan = planPurge({
      candidates: [
        {
          resource: 'share_link',
          resourceId: 'l1',
          createdAt: '2020-01-01T00:00:00.000Z',
        },
        {
          resource: 'business_record',
          resourceId: 'b1',
          createdAt: '2020-01-01T00:00:00.000Z',
          legalHold: true,
        },
      ],
    });
    expect(plan.find((p) => p.resourceId === 'l1')?.action).toBe('delete');
    expect(plan.find((p) => p.resourceId === 'b1')?.action).toBe('audit_keep');
    expect(() => assertPurgeAuthorized(['employee'])).toThrow('purge_denied');

    const gate = summarizeReleaseGate({
      checks: [
        { kind: 'unit', status: 'passed', evidence: 'jest ok' },
        { kind: 'e2e', status: 'blocked', blocker: 'live_im_creds' },
        { kind: 'aria', status: 'not_run' },
      ],
      environmentNotes: ['darwin'],
    });
    expect(gate.ready).toBe(false);
    expect(gate.blockers).toContain('live_im_creds');
    expect(gate.notRun).toContain('aria');
  });
});
