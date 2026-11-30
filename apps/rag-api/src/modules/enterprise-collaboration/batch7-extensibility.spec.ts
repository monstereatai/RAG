import {
  ModuleRegistry,
  PanelRegistry,
  MultiWindowStore,
  assertBrowserAutomation,
  assertConnectorStep,
  assertCrossDeptDispatch,
  assertLocalMcpLaunch,
  assertOpsAutomationRule,
  assertProjectTemplate,
  assertUniqueBotMapping,
  buildDelegation,
  clusterFeedback,
  collectDeptSummary,
  filterProjects,
  proposeSkillCandidate,
  publishSkillCandidate,
  publishTemplate,
  registerChannelAdapters,
  selectExecStrategy,
} from './batch7-extensibility';

describe('Batch7 extensibility contracts', () => {
  it('A07/C10/G11/G12 register modules, templates and panels', () => {
    const registry = new ModuleRegistry();
    registry.register({
      id: 'ops-agent',
      version: '1.0.0',
      kind: 'agent',
      capabilities: ['commerce'],
    });
    expect(() =>
      registry.register({
        id: 'ops-agent',
        version: '1.0.0',
        kind: 'agent',
        capabilities: ['commerce'],
      }),
    ).toThrow('duplicate_registration');
    expect(registry.resolve('agent', 'ops-agent', 'commerce').id).toBe(
      'ops-agent',
    );

    const published = publishTemplate({
      templateId: 'tpl1',
      version: '1',
      lifecycle: 'testing',
      agentIds: ['ops-agent'],
      skillIds: [],
      toolIds: [],
      panelIds: ['sales'],
      evalDatasetRef: 'eval/business',
    });
    expect(published.lifecycle).toBe('published');

    assertProjectTemplate({
      templateId: 'pt1',
      version: '1',
      businessEntity: 'campaign',
      defaultAgentIds: ['ops-agent'],
      skillIds: [],
      toolIds: [],
      runtime: 'sandbox',
      panelIds: ['sales'],
      approvalRequired: true,
    });

    const panels = new PanelRegistry();
    panels.register({
      panelId: 'sales',
      componentKey: 'SalesPanel',
      capabilities: ['metrics'],
      requiredRoles: ['ops'],
      dataLoaderKey: 'salesLoader',
    });
    expect(() =>
      panels.resolve('sales', ['employee']),
    ).toThrow('panel_role_denied');
    expect(panels.resolve('sales', ['ops']).panelId).toBe('sales');
  });

  it('D08/E16/L08 delegation and cross-dept summary', () => {
    const delegation = buildDelegation({
      supervisorAgentId: 'sup',
      childRoleId: 'ops',
      goal: '汇总销售',
      supervisorTools: ['sql', 'notify'],
      requestedTools: ['sql'],
      supervisorScopes: ['sales'],
      requestedScopes: ['sales'],
      context: { projectId: 'p1', secret: 'x' },
      allowedContextKeys: ['projectId'],
    });
    expect(delegation.contextKeys).toEqual(['projectId']);
    expect(() =>
      buildDelegation({
        supervisorAgentId: 'sup',
        childRoleId: 'ops',
        goal: 'x',
        supervisorTools: ['sql'],
        requestedTools: ['shell'],
        supervisorScopes: ['sales'],
        requestedScopes: ['sales'],
        context: {},
        allowedContextKeys: [],
      }),
    ).toThrow('delegation_tool_escalation');

    assertCrossDeptDispatch({
      rule: {
        hqGroupId: 'g0',
        visibleRoleIds: ['ops'],
        projectId: 'p1',
        departmentIds: ['d1'],
      },
      targetRoleId: 'ops',
      targetDepartmentId: 'd1',
      payloadKeys: ['metric'],
      allowedPayloadKeys: ['metric'],
    });

    const summary = collectDeptSummary({
      request: {
        supervisorId: 's1',
        departmentIds: ['d1', 'd2'],
        metricIds: ['gmv'],
      },
      authorizedDepartments: ['d1'],
      metrics: [{ departmentId: 'd1', metricId: 'gmv', value: 10 }],
    });
    expect(summary.rows).toEqual([
      { departmentId: 'd1', metricId: 'gmv', value: 10, missing: false },
    ]);
  });

  it('G13/H13/I16/J11/J18 project list, ops rules, strategy, bots, adapters', () => {
    expect(
      filterProjects(
        [
          {
            projectId: 'p1',
            name: '春节活动',
            favorite: true,
            archived: false,
            memberIds: ['u1'],
          },
          {
            projectId: 'p2',
            name: '日常',
            favorite: false,
            archived: true,
            memberIds: [],
          },
        ],
        { query: '春', favoritesOnly: true },
      ),
    ).toHaveLength(1);

    assertOpsAutomationRule({
      ruleId: 'r1',
      kind: 'inventory_threshold',
      timezone: 'Asia/Shanghai',
      threshold: 10,
      metricId: 'stock',
    });
    expect(
      selectExecStrategy({
        complexity: 'low',
        needsRetrieval: false,
        deterministic: true,
        hasWorkflow: false,
        toolAllowed: true,
      }),
    ).toBe('direct_tool');
    expect(
      selectExecStrategy({
        complexity: 'high',
        needsRetrieval: false,
        deterministic: false,
        hasWorkflow: true,
        toolAllowed: true,
      }),
    ).toBe('workflow_dag');

    assertUniqueBotMapping([
      { platform: 'dingtalk', botId: 'b1', agentId: 'a1' },
      { platform: 'wecom', botId: 'b1', agentId: 'a2' },
    ]);
    expect(() =>
      assertUniqueBotMapping([
        { platform: 'dingtalk', botId: 'b1', agentId: 'a1' },
        { platform: 'dingtalk', botId: 'b1', agentId: 'a2' },
      ]),
    ).toThrow('duplicate_bot_mapping');

    const adapters = registerChannelAdapters([
      {
        adapterId: 'dt',
        channel: 'dingtalk',
        capabilities: ['receive', 'reply'],
      },
      {
        adapterId: 'wc',
        channel: 'wecom',
        capabilities: ['receive', 'reply', 'card'],
      },
    ]);
    expect(adapters.get('dingtalk')?.adapterId).toBe('dt');
  });

  it('L07/M06/M07/N10–N12 connectors, skills feedback, mcp, windows, browser', () => {
    assertConnectorStep({
      connectorId: 'erp1',
      system: 'erp',
      trigger: 'schedule',
      inputSchema: ['sku'],
      outputSchema: ['stock'],
    });

    const candidate = proposeSkillCandidate({
      candidateId: 'c1',
      scenario: '补货',
      steps: ['查库存', '建议'],
      tools: ['sql'],
      boundaries: ['只读'],
      sourceRunIds: ['run1'],
    });
    expect(() =>
      publishSkillCandidate(candidate, false, true),
    ).toThrow('skill_eval_failed');
    expect(publishSkillCandidate(candidate, true, true).status).toBe(
      'published',
    );
    expect(
      clusterFeedback([
        {
          kind: 'bad_case',
          evidenceRef: 'e1',
          improvementTarget: 'prompt',
        },
        {
          kind: 'bad_case',
          evidenceRef: 'e2',
          improvementTarget: 'prompt',
        },
      ])['bad_case:prompt'],
    ).toBe(2);

    assertLocalMcpLaunch({
      install: {
        packageId: 'mcp-fs',
        version: '1',
        source: 'official',
        trusted: true,
        allowedTools: ['read'],
      },
      userAuthorized: true,
      requestedTools: ['read'],
    });

    const windows = new MultiWindowStore();
    windows.open({ windowId: 'w1', projectId: 'p1', ui: { zoom: 1 } });
    expect(windows.restore('w1').projectId).toBe('p1');
    windows.close('w1');
    expect(() => windows.restore('w1')).toThrow('window_missing');

    expect(() =>
      assertBrowserAutomation({
        userAuthorizedPages: ['https://docs.example'],
        targetUrl: 'https://evil.example',
        sensitiveAction: false,
        sensitiveApproved: false,
      }),
    ).toThrow('browser_page_denied');
  });
});
