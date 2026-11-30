import { z } from 'zod';
import { ToolExecutionPolicyService } from '../../tools/tool-execution-policy.service';
import type { McpProvider } from '../../providers/mcp/mcp.provider';
import { ToolSchedulingService } from './tool-scheduling.service';

describe('ToolSchedulingService (I05)', () => {
  function createService(mcpToolPolicy?: Record<string, unknown>) {
    const mcpProvider = {
      getToolPolicy: jest.fn((name: string) =>
        name === 'mcp_tenant_crm_read' ? mcpToolPolicy : undefined,
      ),
    } as unknown as McpProvider;
    const policy = new ToolExecutionPolicyService(mcpProvider);
    return new ToolSchedulingService(policy);
  }

  it('loads minimal authorized capability set and blocks prompt-injected or unauthorized tools', () => {
    const service = createService({
      name: 'mcp_tenant_crm_read',
      source: 'mcp',
      risk: 'low',
      permission: 'read',
      timeoutMs: 5000,
      audit: true,
      fallback: 'skip',
      owner: 'crm',
      modes: ['production'],
      tenantScope: 'tenant',
    });

    const result = service.resolveMinimalCapabilitySet({
      mode: 'production',
      role: 'backend',
      tenantId: 'tenant-1',
      taskRequiredTools: [
        'backend_contract_search',
        'product_knowledge_search',
        'mcp_tenant_crm_read',
        'mcp_tools',
        'prompt_injected_shell_exec',
      ],
      userAuthorizedTools: [
        'backend_contract_search',
        'product_knowledge_search',
        'mcp_tenant_crm_read',
        'prompt_injected_shell_exec',
      ],
      availableSkills: ['ecommerce-analysis', 'ecommerce-marketing'],
      taskRequiredSkills: ['ecommerce-analysis'],
    });

    expect(result.allowedTools).toEqual([
      'backend_contract_search',
      'mcp_tenant_crm_read',
    ]);
    expect(result.blockedTools.map((b) => b.toolName)).toEqual([
      'product_knowledge_search',
      'mcp_tools',
      'prompt_injected_shell_exec',
    ]);
    expect(result.allowedSkills).toEqual(['ecommerce-analysis']);
  });

  it('validates arguments, enforces approval for writes, and deduplicates repeat writes by idempotencyKey', async () => {
    const service = createService();
    const schema = z.object({ content: z.string().min(1) });
    const writeExec = jest.fn().mockResolvedValue({ saved: true });

    const badArgs = await service.executeScheduledTool({
      runId: 'run-1',
      toolName: 'artifact_generate',
      args: { content: '' },
      argSchema: schema,
      context: { mode: 'production', role: 'backend', tenantId: 't-1' },
      approvalGranted: true,
      approvalGrantedBy: 'owner-1',
      execute: writeExec,
    });
    expect(badArgs.receipt.status).toBe('failed');
    expect(badArgs.receipt.blockedReason).toBe('INVALID_TOOL_ARGUMENTS');
    expect(writeExec).not.toHaveBeenCalled();

    const unapproved = await service.executeScheduledTool({
      runId: 'run-1',
      toolName: 'artifact_generate',
      args: { content: 'spec v1' },
      argSchema: schema,
      context: { mode: 'production', role: 'backend', tenantId: 't-1' },
      execute: writeExec,
    });
    expect(unapproved.receipt.status).toBe('blocked');
    expect(unapproved.receipt.blockedReason).toBe('APPROVAL_REQUIRED');

    const firstWrite = await service.executeScheduledTool({
      runId: 'run-1',
      toolName: 'artifact_generate',
      args: { content: 'spec v1' },
      argSchema: schema,
      context: { mode: 'production', role: 'backend', tenantId: 't-1' },
      approvalGranted: true,
      approvalGrantedBy: 'owner-1',
      sideEffect: true,
      idempotencyKey: 'write-1',
      execute: writeExec,
    });
    expect(firstWrite.receipt.status).toBe('success');
    expect(writeExec).toHaveBeenCalledTimes(1);

    const repeatWrite = await service.executeScheduledTool({
      runId: 'run-1',
      toolName: 'artifact_generate',
      args: { content: 'spec v1' },
      argSchema: schema,
      context: { mode: 'production', role: 'backend', tenantId: 't-1' },
      approvalGranted: true,
      approvalGrantedBy: 'owner-1',
      sideEffect: true,
      idempotencyKey: 'write-1',
      execute: writeExec,
    });
    expect(repeatWrite.receipt.status).toBe('deduplicated');
    expect(writeExec).toHaveBeenCalledTimes(1);
  });

  it('enforces timeout, safe retry on read-only transient failures, and bounded output truncation', async () => {
    const service = createService();

    const readExec = jest
      .fn()
      .mockRejectedValueOnce(new Error('ETIMEDOUT upstream'))
      .mockResolvedValueOnce({ text: 'A'.repeat(300) });

    const retried = await service.executeScheduledTool({
      runId: 'run-2',
      toolName: 'backend_contract_search',
      args: { q: 'docs' },
      context: { mode: 'production', role: 'backend', tenantId: 't-1' },
      maxSafeRetries: 1,
      maxOutputChars: 80,
      execute: readExec,
    });
    expect(retried.receipt.status).toBe('success');
    expect(retried.receipt.attempts).toBe(2);
    expect(retried.receipt.truncated).toBe(true);
    expect(retried.receipt.outputSummary).toContain('[truncated:');

    const slowExec = jest.fn(
      (_args: unknown, signal: AbortSignal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const timedOut = await service.executeScheduledTool({
      runId: 'run-2',
      toolName: 'backend_contract_search',
      args: { q: 'slow' },
      context: { mode: 'production', role: 'backend', tenantId: 't-1' },
      timeoutMs: 25,
      maxSafeRetries: 0,
      execute: slowExec,
    });
    expect(timedOut.receipt.status).toBe('failed');
    expect(timedOut.receipt.error).toContain('超时');
  });

  it('revalidates effective authorization immediately before tool execution', async () => {
    const policy = new ToolExecutionPolicyService();
    const effectiveAuthorization = {
      authorize: jest.fn().mockResolvedValue({
        allowed: false,
        reason: '员工缺少权限 platform.write',
        employeeAllowed: false,
        agentAllowed: true,
        projectAllowed: true,
        groupAllowed: true,
        effectiveScope: { tenantId: 't-1', userId: 'u-1' },
      }),
    };
    const service = new ToolSchedulingService(
      policy,
      effectiveAuthorization as never,
    );
    const result = await service.executeScheduledTool({
      runId: 'run-authz',
      toolName: 'backend_contract_search',
      args: { q: 'x' },
      context: { mode: 'production', role: 'backend', tenantId: 't-1' },
      userId: 'u-1',
      requiredPermission: 'platform.write',
      execute: async () => ({ ok: true }),
    });
    expect(result.receipt.status).toBe('blocked');
    expect(result.receipt.blockedReason).toBe('EFFECTIVE_AUTHZ_DENIED');
    expect(effectiveAuthorization.authorize).toHaveBeenCalled();
  });
});

