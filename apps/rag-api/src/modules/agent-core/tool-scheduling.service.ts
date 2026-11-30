import { Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { ZodTypeAny } from 'zod';
import {
  ToolExecutionPolicyService,
  type ToolExecutionContext,
} from '../../tools/tool-execution-policy.service';
import { executeWithToolTimeout } from '../../tools/tool-execution.service';
import { toolRegistry } from '../../tools/tool-registry';
import { EffectiveAuthorizationService } from './effective-authorization.service';

export interface MinimalCapabilitySetInput {
  mode: ToolExecutionContext['mode'];
  role?: string;
  tenantId?: string;
  pluginKeys?: string[];
  allowedToolNames?: string[];
  taskRequiredTools?: string[];
  userAuthorizedTools?: string[];
  availableSkills?: string[];
  taskRequiredSkills?: string[];
}

export interface MinimalCapabilitySetResult {
  allowedTools: string[];
  blockedTools: Array<{ toolName: string; reason: string }>;
  allowedSkills: string[];
}

export interface ScheduledToolRequest<TArgs = unknown, TResult = unknown> {
  runId: string;
  toolName: string;
  args: TArgs;
  argSchema?: ZodTypeAny;
  context: ToolExecutionContext;
  userAuthorizedTools?: string[];
  /** O03.03 — re-check effective authorization immediately before execute. */
  userId?: string;
  requiredPermission?: string;
  agentId?: string;
  authorizedAgentIds?: string[];
  projectId?: string;
  authorizedProjectIds?: string[];
  groupId?: string;
  authorizedGroupIds?: string[];
  callCountSoFar?: number;
  maxCallsPerRun?: number;
  timeoutMs?: number;
  maxOutputChars?: number;
  maxSafeRetries?: number;
  sideEffect?: boolean;
  idempotencyKey?: string;
  approvalGranted?: boolean;
  approvalGrantedBy?: string;
  signal?: AbortSignal;
  execute: (args: TArgs, signal: AbortSignal) => Promise<TResult>;
}

export interface ToolInvocationReceipt {
  callId: string;
  receiptId: string;
  runId: string;
  toolName: string;
  idempotencyKey?: string;
  sideEffect: boolean;
  status: 'success' | 'blocked' | 'failed' | 'deduplicated';
  attempts: number;
  durationMs: number;
  outputSummary: string;
  truncated: boolean;
  fullOutputLength: number;
  error?: string;
  blockedReason?: string;
  recordedAt: string;
}

@Injectable()
export class ToolSchedulingService {
  private readonly receiptsByKey = new Map<string, ToolInvocationReceipt>();
  private readonly invocationLogs: ToolInvocationReceipt[] = [];

  constructor(
    @Optional() private readonly policy?: ToolExecutionPolicyService,
    @Optional()
    private readonly effectiveAuthorization?: EffectiveAuthorizationService,
  ) {}

  resolveMinimalCapabilitySet(
    input: MinimalCapabilitySetInput,
  ): MinimalCapabilitySetResult {
    const policy = this.policy ?? new ToolExecutionPolicyService();
    const candidateNames = input.taskRequiredTools?.length
      ? [...new Set(input.taskRequiredTools)]
      : toolRegistry.map((item) => item.name);

    const allowedTools: string[] = [];
    const blockedTools: Array<{ toolName: string; reason: string }> = [];

    for (const toolName of candidateNames) {
      if (
        input.userAuthorizedTools &&
        !input.userAuthorizedTools.includes(toolName)
      ) {
        blockedTools.push({
          toolName,
          reason: '用户未获授权使用该工具',
        });
        continue;
      }

      const decision = policy.decide(toolName, {
        mode: input.mode,
        role: input.role,
        tenantId: input.tenantId,
        pluginKeys: input.pluginKeys,
        allowedToolNames: input.allowedToolNames,
      });
      if (!decision.allowed) {
        blockedTools.push({ toolName, reason: decision.reason });
        continue;
      }
      allowedTools.push(toolName);
    }

    const availableSkills = input.availableSkills ?? [];
    const allowedSkills = input.taskRequiredSkills?.length
      ? availableSkills.filter((skill) =>
          input.taskRequiredSkills!.includes(skill),
        )
      : availableSkills;

    return {
      allowedTools,
      blockedTools,
      allowedSkills,
    };
  }

  async executeScheduledTool<TArgs, TResult>(
    request: ScheduledToolRequest<TArgs, TResult>,
  ): Promise<{ result?: TResult; receipt: ToolInvocationReceipt }> {
    const startedAt = Date.now();
    const callId = `call_${randomUUID()}`;
    const receiptId = `rcpt_${randomUUID()}`;
    const policy = this.policy ?? new ToolExecutionPolicyService();
    const maxCalls = request.maxCallsPerRun ?? 24;
    const callCount = request.callCountSoFar ?? 0;

    if (callCount >= maxCalls) {
      return this.recordFailure({
        callId,
        receiptId,
        request,
        startedAt,
        sideEffect: Boolean(request.sideEffect),
        status: 'blocked',
        error: `超出单次运行工具调用上限 (${maxCalls})`,
        blockedReason: 'MAX_TOOL_CALLS_EXCEEDED',
      });
    }

    if (
      request.userAuthorizedTools &&
      !request.userAuthorizedTools.includes(request.toolName)
    ) {
      return this.recordFailure({
        callId,
        receiptId,
        request,
        startedAt,
        sideEffect: Boolean(request.sideEffect),
        status: 'blocked',
        error: `工具 ${request.toolName} 不在用户授权范围内`,
        blockedReason: 'UNAUTHORIZED_TOOL',
      });
    }

    const decision = policy.decide(request.toolName, request.context);
    const isSideEffect = Boolean(
      request.sideEffect || decision.entry?.permission === 'write',
    );
    if (!decision.allowed) {
      return this.recordFailure({
        callId,
        receiptId,
        request,
        startedAt,
        sideEffect: isSideEffect,
        status: 'blocked',
        error: decision.reason,
        blockedReason: 'POLICY_DENIED',
      });
    }

    if (
      decision.requiresApproval &&
      (!request.approvalGranted || !request.approvalGrantedBy?.trim())
    ) {
      return this.recordFailure({
        callId,
        receiptId,
        request,
        startedAt,
        sideEffect: isSideEffect,
        status: 'blocked',
        error: `工具 ${request.toolName} 需要显式审批与审批人标识`,
        blockedReason: 'APPROVAL_REQUIRED',
      });
    }

    // O03.03 — re-decide policy immediately before side effects / execution.
    const freshDecision = policy.decide(request.toolName, request.context);
    if (!freshDecision.allowed) {
      return this.recordFailure({
        callId,
        receiptId,
        request,
        startedAt,
        sideEffect: isSideEffect,
        status: 'blocked',
        error: freshDecision.reason,
        blockedReason: 'POLICY_REVALIDATION_DENIED',
      });
    }
    if (
      freshDecision.requiresApproval &&
      (!request.approvalGranted || !request.approvalGrantedBy?.trim())
    ) {
      return this.recordFailure({
        callId,
        receiptId,
        request,
        startedAt,
        sideEffect: isSideEffect,
        status: 'blocked',
        error: `工具 ${request.toolName} 审批状态在执行前复验失败`,
        blockedReason: 'APPROVAL_REVALIDATION_FAILED',
      });
    }

    if (request.userId?.trim() && this.effectiveAuthorization) {
      const authz = await this.effectiveAuthorization.authorize({
        userId: request.userId,
        tenantId: request.context.tenantId ?? 'legacy',
        requiredPermission: request.requiredPermission,
        agentId: request.agentId,
        authorizedAgentIds: request.authorizedAgentIds,
        projectId: request.projectId,
        authorizedProjectIds: request.authorizedProjectIds,
        groupId: request.groupId,
        authorizedGroupIds: request.authorizedGroupIds,
        toolName: request.toolName,
        toolContext: request.context,
      });
      if (!authz.allowed) {
        return this.recordFailure({
          callId,
          receiptId,
          request,
          startedAt,
          sideEffect: isSideEffect,
          status: 'blocked',
          error: authz.reason,
          blockedReason: 'EFFECTIVE_AUTHZ_DENIED',
        });
      }
    }

    let parsedArgs = request.args;
    if (request.argSchema) {
      const validation = request.argSchema.safeParse(request.args);
      if (!validation.success) {
        return this.recordFailure({
          callId,
          receiptId,
          request,
          startedAt,
          sideEffect: isSideEffect,
          status: 'failed',
          error: `工具参数校验失败: ${validation.error.issues.map((i) => i.message).join('; ')}`,
          blockedReason: 'INVALID_TOOL_ARGUMENTS',
        });
      }
      parsedArgs = validation.data as TArgs;
    }

    const scopedKey = request.idempotencyKey
      ? `${request.context.tenantId ?? 'legacy'}:${request.toolName}:${request.idempotencyKey}`
      : undefined;
    if (isSideEffect && scopedKey) {
      const existing = this.receiptsByKey.get(scopedKey);
      if (existing) {
        const dedupReceipt: ToolInvocationReceipt = {
          ...existing,
          callId,
          status: 'deduplicated',
          durationMs: Math.max(0, Date.now() - startedAt),
          recordedAt: new Date().toISOString(),
        };
        this.invocationLogs.push(dedupReceipt);
        return { receipt: dedupReceipt };
      }
    }

    const timeoutMs = request.timeoutMs ?? decision.entry?.timeoutMs ?? 10_000;
    const maxSafeRetries = isSideEffect
      ? 0
      : Math.max(0, Math.min(2, request.maxSafeRetries ?? 1));

    let attempts = 0;
    let lastError: unknown;
    while (attempts <= maxSafeRetries) {
      attempts += 1;
      try {
        const output = await executeWithToolTimeout(
          request.toolName,
          timeoutMs,
          (signal) => request.execute(parsedArgs, signal),
          request.signal,
        );
        const { summary, truncated, fullLength } = this.summarizeOutput(
          output,
          request.maxOutputChars ?? 2000,
        );
        const receipt: ToolInvocationReceipt = {
          callId,
          receiptId,
          runId: request.runId,
          toolName: request.toolName,
          ...(request.idempotencyKey
            ? { idempotencyKey: request.idempotencyKey }
            : {}),
          sideEffect: isSideEffect,
          status: 'success',
          attempts,
          durationMs: Math.max(0, Date.now() - startedAt),
          outputSummary: summary,
          truncated,
          fullOutputLength: fullLength,
          recordedAt: new Date().toISOString(),
        };
        if (isSideEffect && scopedKey) {
          this.receiptsByKey.set(scopedKey, receipt);
        }
        this.invocationLogs.push(receipt);
        return { result: output, receipt };
      } catch (error) {
        lastError = error;
        if (
          attempts > maxSafeRetries ||
          !this.isTransientRetryableError(error)
        ) {
          break;
        }
      }
    }

    return this.recordFailure({
      callId,
      receiptId,
      request,
      startedAt,
      sideEffect: isSideEffect,
      status: 'failed',
      attempts,
      error: (lastError as Error)?.message ?? '工具执行失败',
    });
  }

  getInvocationLogs(runId?: string): ToolInvocationReceipt[] {
    if (!runId) return [...this.invocationLogs];
    return this.invocationLogs.filter((item) => item.runId === runId);
  }

  private isTransientRetryableError(error: unknown): boolean {
    const message = ((error as Error)?.message ?? '').toLowerCase();
    return (
      message.includes('etimedout') ||
      message.includes('econnreset') ||
      message.includes('429') ||
      message.includes('503')
    );
  }

  private summarizeOutput(
    output: unknown,
    maxChars: number,
  ): { summary: string; truncated: boolean; fullLength: number } {
    const serialized =
      typeof output === 'string'
        ? output
        : (JSON.stringify(output ?? null) ?? 'null');
    const fullLength = serialized.length;
    if (fullLength <= maxChars) {
      return { summary: serialized, truncated: false, fullLength };
    }
    return {
      summary: `${serialized.slice(0, Math.max(16, maxChars))}...[truncated:${fullLength - maxChars}]`,
      truncated: true,
      fullLength,
    };
  }

  private recordFailure(input: {
    callId: string;
    receiptId: string;
    request: ScheduledToolRequest<unknown, unknown>;
    startedAt: number;
    sideEffect: boolean;
    status: 'blocked' | 'failed';
    attempts?: number;
    error: string;
    blockedReason?: string;
  }): { receipt: ToolInvocationReceipt } {
    const receipt: ToolInvocationReceipt = {
      callId: input.callId,
      receiptId: input.receiptId,
      runId: input.request.runId,
      toolName: input.request.toolName,
      ...(input.request.idempotencyKey
        ? { idempotencyKey: input.request.idempotencyKey }
        : {}),
      sideEffect: input.sideEffect,
      status: input.status,
      attempts: input.attempts ?? 0,
      durationMs: Math.max(0, Date.now() - input.startedAt),
      outputSummary: '',
      truncated: false,
      fullOutputLength: 0,
      error: input.error,
      ...(input.blockedReason ? { blockedReason: input.blockedReason } : {}),
      recordedAt: new Date().toISOString(),
    };
    this.invocationLogs.push(receipt);
    return { receipt };
  }
}
