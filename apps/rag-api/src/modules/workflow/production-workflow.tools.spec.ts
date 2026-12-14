import {
  PRODUCTION_ROLE_TOOL_POLICIES,
  ProductionWorkflowTools,
} from './production-workflow.tools';

describe('ProductionWorkflowTools', () => {
  it('uses a role-specific allowlisted search tool', async () => {
    const retrieveDetailed = jest.fn().mockResolvedValue({
      chunks: [
        {
          id: 'chunk-1',
          docId: 'doc-1',
          chunkIndex: 2,
          content: '前端埋点必须包含 activity_id。',
          totalScore: 0.9,
        },
      ],
    });
    const service = new ProductionWorkflowTools(
      { retrieveDetailed } as never,
      { decide: jest.fn().mockReturnValue({ allowed: true }) },
      {
        run: jest.fn().mockResolvedValue({
          status: 'completed',
          output: {
            retrieval: {
              chunks: [
                {
                  id: 'chunk-1',
                  docId: 'doc-1',
                  chunkIndex: 2,
                  content: '前端埋点必须包含 activity_id。',
                  totalScore: 0.9,
                },
              ],
            },
          },
        }),
      } as never,
    );

    const result = await service.gather('frontend', {
      projectId: 'project-1',
      brief: '检查活动页面埋点方案',
      userId: 'user-1',
    });

    expect(result.executions[0].tool).toBe('frontend_engineering_search');
    expect(result.executions[0].status).toBe('success');
    expect(result.evidence[0].id).toBe('chunk-1');
    expect(PRODUCTION_ROLE_TOOL_POLICIES.frontend.maxCalls).toBe(1);
  });

  it('scopes role evidence retrieval to the authenticated tenant and project', async () => {
    const retrieveDetailed = jest.fn().mockResolvedValue({ chunks: [] });
    const run = jest.fn(
      async (input: {
        decide: (state: Record<string, never>) => {
          execute: (signal: AbortSignal) => Promise<unknown>;
        };
      }) => {
        const decision = input.decide({});
        await decision.execute(new AbortController().signal);
        return {
          status: 'completed',
          output: { retrieval: { chunks: [] } },
        };
      },
    );
    const service = new ProductionWorkflowTools(
      { retrieveDetailed } as never,
      { decide: jest.fn().mockReturnValue({ allowed: true }) },
      { run } as never,
    );

    await service.gather('frontend', {
      projectId: 'project-1',
      tenantId: 'tenant-1',
      brief: '检查活动页面埋点方案',
      userId: 'user-1',
    });

    expect(retrieveDetailed).toHaveBeenCalledWith(
      expect.stringContaining('检查活动页面埋点方案'),
      expect.objectContaining({
        tenantId: 'tenant-1',
        scope: { projectId: 'project-1', role: 'frontend' },
      }),
      'user-1',
    );
  });

  it('degrades without inventing evidence when retrieval fails', async () => {
    const service = new ProductionWorkflowTools(
      {
        retrieveDetailed: () => Promise.reject(new Error('milvus timeout')),
      } as never,
      { decide: jest.fn().mockReturnValue({ allowed: true }) },
      {
        execute: jest.fn(
          async (input: { execute: () => Promise<unknown> }) => ({
            status: 'success',
            output: await input.execute(),
            durationMs: 1,
          }),
        ),
      } as never,
    );

    const result = await service.gather('backend', {
      projectId: 'project-1',
      brief: '检查发奖补偿方案',
      userId: 'user-1',
    });

    expect(result.evidence).toEqual([]);
    expect(result.executions[0]).toMatchObject({
      tool: 'backend_contract_search',
      status: 'failed',
      evidenceCount: 0,
    });
  });

  it('keeps backend search focused on general API contracts', async () => {
    const run = jest.fn().mockResolvedValue({
      status: 'completed',
      output: { retrieval: { chunks: [] } },
    });
    const service = new ProductionWorkflowTools(
      { retrieveDetailed: jest.fn() } as never,
      { decide: jest.fn().mockReturnValue({ allowed: true }) },
      { run } as never,
    );

    await service.gather('backend', {
      projectId: 'project-1',
      brief: '实现报名表单接口',
      userId: 'user-1',
    });

    const decision = run.mock.calls[0]?.[0].decide({});
    expect(decision.input.focus).toBe(
      '接口契约、参数校验、权限、数据一致性、幂等、错误处理和可观测性',
    );
    expect(decision.input.query).not.toContain('发奖');
  });
});
