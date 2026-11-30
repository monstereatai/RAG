import { Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  detectDangerousQuery,
  detectPromptInjection,
  sanitizeUntrustedContext,
} from '../../rag/prompts/prompt-injection.guard';
import { SecurityAuditService } from '../metrics/security-audit.service';
import type { RuntimeExecutorId } from '../runtime-adapters/runtime-adapter.contract';

export interface InputAttachmentMeta {
  name: string;
  mimeType?: string;
  sizeBytes: number;
}

export interface InputGovernanceRequest {
  userId: string;
  tenantId?: string;
  groupId?: string;
  projectId?: string;
  channel?: 'web' | 'desktop' | 'group' | 'dingtalk' | 'wecom' | 'api';
  text: string;
  attachments?: InputAttachmentMeta[];
  explicitAgentId?: string;
  preferredExecutor?: RuntimeExecutorId;
  preferredMode?: 'simple' | 'auto' | 'agentic' | 'production';
  untrustedSource?: boolean;
  traceId?: string;
}

export interface RoutingAuthorizationContext {
  authorizedAgentIds?: string[];
  authorizedExecutors?: RuntimeExecutorId[];
  authorizedModes?: Array<'simple' | 'auto' | 'agentic' | 'production'>;
  authorizedProjectIds?: string[];
  knownAgentIds?: string[];
}

export interface GovernedInput {
  userId: string;
  tenantId: string;
  groupId?: string;
  projectId?: string;
  channel: string;
  rawText: string;
  normalizedText: string;
  explicitMentionAgentId?: string;
  attachments: InputAttachmentMeta[];
  untrustedSource: boolean;
  blocked: boolean;
  blockCode?: string;
  blockReason?: string;
  injectionFindings: Array<{ pattern: string; severity: string }>;
}

export type RouteDecisionKind =
  | 'direct_execute'
  | 'rag'
  | 'workflow'
  | 'coding_task'
  | 'clarify'
  | 'reject';

export interface RoutingDecisionRecord {
  traceId: string;
  decision: RouteDecisionKind;
  targetExecutor?: RuntimeExecutorId;
  targetAgentId?: string;
  targetMode?: 'simple' | 'auto' | 'agentic' | 'production';
  authorized: boolean;
  reason: string;
  blockedReason?: string;
  clarificationQuestions?: string[];
  governedInput: GovernedInput;
  decidedAt: string;
}

const MAX_INPUT_LENGTH = 16_000;
const MAX_ATTACHMENTS = 5;
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME_PREFIXES = [
  'text/',
  'image/',
  'application/pdf',
  'application/json',
  'application/zip',
  'application/vnd.openxmlformats-officedocument.',
];
const ALLOWED_EXTENSIONS = new Set([
  '.txt',
  '.md',
  '.pdf',
  '.docx',
  '.xlsx',
  '.pptx',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.json',
  '.csv',
  '.zip',
  '.ts',
  '.js',
  '.py',
]);

@Injectable()
export class InputGovernanceRouterService {
  constructor(
    @Optional() private readonly securityAudit?: SecurityAuditService,
  ) {}

  governInput(request: InputGovernanceRequest): GovernedInput {
    const userId = request.userId?.trim() ?? '';
    const tenantId = request.tenantId?.trim() || 'legacy';
    const channel = request.channel ?? 'web';
    const untrustedSource = Boolean(
      request.untrustedSource ||
      channel === 'group' ||
      channel === 'dingtalk' ||
      channel === 'wecom',
    );
    const rawText = typeof request.text === 'string' ? request.text : '';
    const stripped = rawText.replace(/[\u200b\u200c\u200d]/g, '').trim();
    const attachments = request.attachments ?? [];

    if (!userId) {
      return this.blockedInput(
        userId,
        tenantId,
        channel,
        rawText,
        stripped,
        attachments,
        untrustedSource,
        'INVALID_IDENTITY',
        '缺少有效用户身份 userId',
      );
    }
    if (!stripped && attachments.length === 0) {
      return this.blockedInput(
        userId,
        tenantId,
        channel,
        rawText,
        stripped,
        attachments,
        untrustedSource,
        'EMPTY_INPUT',
        '输入文本和附件不能同时为空',
      );
    }
    if (stripped.length > MAX_INPUT_LENGTH) {
      return this.blockedInput(
        userId,
        tenantId,
        channel,
        rawText,
        stripped.slice(0, MAX_INPUT_LENGTH),
        attachments,
        untrustedSource,
        'INPUT_TOO_LONG',
        `输入长度超出上限 ${MAX_INPUT_LENGTH} 字符`,
      );
    }

    const attachmentError = this.validateAttachments(attachments);
    if (attachmentError) {
      return this.blockedInput(
        userId,
        tenantId,
        channel,
        rawText,
        stripped,
        attachments,
        untrustedSource,
        'INVALID_ATTACHMENT',
        attachmentError,
      );
    }

    const dangerous = detectDangerousQuery(stripped);
    if (dangerous.length > 0) {
      return this.blockedInput(
        userId,
        tenantId,
        channel,
        rawText,
        stripped,
        attachments,
        untrustedSource,
        'DANGEROUS_QUERY_BLOCKED',
        `检测到高风险破坏性操作：${dangerous.map((d) => d.pattern).join('、')}`,
      );
    }

    const injections = detectPromptInjection(stripped);
    const hasHighInjection = injections.some(
      (item) => item.severity === 'high',
    );
    if (hasHighInjection) {
      return {
        userId,
        tenantId,
        groupId: request.groupId?.trim() || undefined,
        projectId: request.projectId?.trim() || undefined,
        channel,
        rawText,
        normalizedText: sanitizeUntrustedContext(stripped),
        explicitMentionAgentId:
          request.explicitAgentId?.trim() ||
          this.extractMentionAgentId(stripped),
        attachments,
        untrustedSource,
        blocked: true,
        blockCode: 'PROMPT_INJECTION_BLOCKED',
        blockReason: `检测到高风险提示注入：${injections.map((i) => i.pattern).join('、')}`,
        injectionFindings: injections.map((i) => ({
          pattern: i.pattern,
          severity: i.severity,
        })),
      };
    }

    const normalizedText = untrustedSource
      ? sanitizeUntrustedContext(stripped)
      : stripped;
    return {
      userId,
      tenantId,
      groupId: request.groupId?.trim() || undefined,
      projectId: request.projectId?.trim() || undefined,
      channel,
      rawText,
      normalizedText,
      explicitMentionAgentId:
        request.explicitAgentId?.trim() || this.extractMentionAgentId(stripped),
      attachments,
      untrustedSource,
      blocked: false,
      injectionFindings: injections.map((i) => ({
        pattern: i.pattern,
        severity: i.severity,
      })),
    };
  }

  routeRequest(
    request: InputGovernanceRequest,
    auth: RoutingAuthorizationContext = {},
  ): RoutingDecisionRecord {
    const traceId = request.traceId?.trim() || `route_${randomUUID()}`;
    const governed = this.governInput(request);
    const decidedAt = new Date().toISOString();

    if (governed.blocked) {
      this.securityAudit?.record({
        pattern: governed.blockCode ?? 'INPUT_BLOCKED',
        route: `input-governance:${governed.channel}`,
        userId: governed.userId || undefined,
        query: governed.normalizedText || governed.rawText,
      });
      return {
        traceId,
        decision: 'reject',
        authorized: false,
        reason: governed.blockReason ?? '输入治理拦截',
        blockedReason: governed.blockCode,
        governedInput: governed,
        decidedAt,
      };
    }

    if (
      governed.projectId &&
      auth.authorizedProjectIds &&
      !auth.authorizedProjectIds.includes(governed.projectId)
    ) {
      return {
        traceId,
        decision: 'reject',
        authorized: false,
        reason: `用户无权访问项目 ${governed.projectId}`,
        blockedReason: 'UNAUTHORIZED_PROJECT',
        governedInput: governed,
        decidedAt,
      };
    }

    const explicitAgent = governed.explicitMentionAgentId;
    if (explicitAgent) {
      if (auth.knownAgentIds && !auth.knownAgentIds.includes(explicitAgent)) {
        return {
          traceId,
          decision: 'reject',
          targetAgentId: explicitAgent,
          authorized: false,
          reason: `未找到指定角色/数字员工 ${explicitAgent}`,
          blockedReason: 'UNKNOWN_AGENT_ROLE',
          governedInput: governed,
          decidedAt,
        };
      }
      if (
        auth.authorizedAgentIds &&
        !auth.authorizedAgentIds.includes(explicitAgent)
      ) {
        return {
          traceId,
          decision: 'reject',
          targetAgentId: explicitAgent,
          authorized: false,
          reason: `用户无权调度显式指定的 Agent ${explicitAgent}`,
          blockedReason: 'UNAUTHORIZED_AGENT_ROUTING',
          governedInput: governed,
          decidedAt,
        };
      }
    }

    if (
      request.preferredMode &&
      auth.authorizedModes &&
      !auth.authorizedModes.includes(request.preferredMode)
    ) {
      return {
        traceId,
        decision: 'reject',
        targetMode: request.preferredMode,
        authorized: false,
        reason: `用户无权使用执行模式 ${request.preferredMode}`,
        blockedReason: 'UNAUTHORIZED_MODE_ROUTING',
        governedInput: governed,
        decidedAt,
      };
    }

    if (
      request.preferredExecutor &&
      auth.authorizedExecutors &&
      !auth.authorizedExecutors.includes(request.preferredExecutor)
    ) {
      return {
        traceId,
        decision: 'reject',
        targetExecutor: request.preferredExecutor,
        authorized: false,
        reason: `用户无权路由到执行器 ${request.preferredExecutor}`,
        blockedReason: 'UNAUTHORIZED_EXECUTOR_ROUTING',
        governedInput: governed,
        decidedAt,
      };
    }

    const clarificationQuestions = this.detectClarificationNeeds(
      governed.normalizedText,
      explicitAgent,
    );
    if (clarificationQuestions.length > 0) {
      return {
        traceId,
        decision: 'clarify',
        targetAgentId: explicitAgent,
        targetMode: request.preferredMode ?? 'auto',
        authorized: true,
        reason: '需求缺少关键上下文或存在指代歧义，需先澄清再执行',
        clarificationQuestions,
        governedInput: governed,
        decidedAt,
      };
    }

    if (request.preferredExecutor) {
      return {
        traceId,
        decision: this.decisionFromExecutor(request.preferredExecutor),
        targetExecutor: request.preferredExecutor,
        targetAgentId: explicitAgent,
        targetMode: request.preferredMode ?? 'auto',
        authorized: true,
        reason: `遵循用户显式指定执行器 ${request.preferredExecutor}${explicitAgent ? ` 与 Agent @${explicitAgent}` : ''}`,
        governedInput: governed,
        decidedAt,
      };
    }

    if (request.preferredMode === 'simple') {
      return {
        traceId,
        decision: 'direct_execute',
        targetExecutor: 'rag',
        targetAgentId: explicitAgent,
        targetMode: 'simple',
        authorized: true,
        reason: '遵循用户显式指定的简单问答模式',
        governedInput: governed,
        decidedAt,
      };
    }

    if (request.preferredMode === 'production') {
      return {
        traceId,
        decision: 'workflow',
        targetExecutor: 'workflow',
        targetAgentId: explicitAgent,
        targetMode: 'production',
        authorized: true,
        reason: '遵循用户显式指定的产研工作流模式',
        governedInput: governed,
        decidedAt,
      };
    }

    const classified = this.classifyTask(governed.normalizedText);
    return {
      traceId,
      decision: classified.decision,
      targetExecutor: classified.executor,
      targetAgentId: explicitAgent,
      targetMode: request.preferredMode ?? 'auto',
      authorized: true,
      reason: explicitAgent
        ? `优先路由至显式 @${explicitAgent}，并按任务特征匹配 ${classified.executor}（${classified.reason}）`
        : classified.reason,
      governedInput: governed,
      decidedAt,
    };
  }

  private validateAttachments(
    attachments: InputAttachmentMeta[],
  ): string | null {
    if (attachments.length > MAX_ATTACHMENTS) {
      return `附件数量 ${attachments.length} 超出上限 ${MAX_ATTACHMENTS}`;
    }
    for (const file of attachments) {
      if (!file.name?.trim()) return '附件缺少文件名';
      if (!Number.isFinite(file.sizeBytes) || file.sizeBytes < 0) {
        return `附件 ${file.name} 大小无效`;
      }
      if (file.sizeBytes > MAX_ATTACHMENT_BYTES) {
        return `附件 ${file.name} 超过 10MB 限制`;
      }
      const extMatch = /\.[^.]+$/.exec(file.name.toLowerCase());
      const extOk = extMatch ? ALLOWED_EXTENSIONS.has(extMatch[0]) : false;
      const mimeOk = file.mimeType
        ? ALLOWED_MIME_PREFIXES.some((prefix) =>
            file.mimeType!.toLowerCase().startsWith(prefix),
          )
        : false;
      if (!extOk && !mimeOk) {
        return `不支持的附件格式：${file.name}`;
      }
    }
    return null;
  }

  private extractMentionAgentId(text: string): string | undefined {
    const match = /(?:^|\s)@([a-zA-Z0-9_-]{2,48})(?=\s|$|[,:，：])/.exec(text);
    return match?.[1];
  }

  private detectClarificationNeeds(
    text: string,
    explicitAgent?: string,
  ): string[] {
    const stripped = text.replace(/@[a-zA-Z0-9_-]+/g, '').trim();
    if (!stripped) {
      return ['请说明希望处理的具体问题或任务目标。'];
    }
    const ambiguousOnly =
      /^(?:处理一下|帮我看下|看下这个|审批通过|发一下|查一下|优化一下|继续)[。！!？?]*$/i;
    if (ambiguousOnly.test(stripped)) {
      return [
        explicitAgent
          ? `已识别指定 @${explicitAgent}，请补充具体对象、项目或操作参数。`
          : '当前指令缺少具体目标对象或上下文，请补充需要处理的项目、文档或操作详情。',
      ];
    }
    const multiPartAmbiguous =
      /(?:对比|同步|修改).{0,8}(?:那个|这个|上面那个|它们)/.test(stripped) &&
      stripped.length < 24;
    if (multiPartAmbiguous) {
      return ['请明确指代的具体项目、文档或任务编号。'];
    }
    return [];
  }

  private classifyTask(text: string): {
    decision: RouteDecisionKind;
    executor: RuntimeExecutorId;
    reason: string;
  } {
    if (
      /(?:修复代码|改代码|写单测|单元测试|运行\s*qa|代码验证|sandbox|git\s+diff|修\s*bug)/i.test(
        text,
      )
    ) {
      return {
        decision: 'coding_task',
        executor: 'coding_task',
        reason: '识别到编码/沙箱测试任务，路由至 CodingTask 执行器',
      };
    }
    if (
      /(?:产研工作流|多岗位|完整方案|从零开发|需求分析到上线|prd|架构设计.*实现)/i.test(
        text,
      )
    ) {
      return {
        decision: 'workflow',
        executor: 'workflow',
        reason: '识别到跨岗位复杂交付任务，路由至 Workflow 执行器',
      };
    }
    return {
      decision: 'rag',
      executor: 'rag',
      reason: '普通知识问答或检索查询，路由至 RAG 执行器',
    };
  }

  private decisionFromExecutor(executor: RuntimeExecutorId): RouteDecisionKind {
    if (executor === 'workflow') return 'workflow';
    if (executor === 'coding_task') return 'coding_task';
    return 'rag';
  }

  private blockedInput(
    userId: string,
    tenantId: string,
    channel: string,
    rawText: string,
    normalizedText: string,
    attachments: InputAttachmentMeta[],
    untrustedSource: boolean,
    blockCode: string,
    blockReason: string,
  ): GovernedInput {
    return {
      userId,
      tenantId,
      channel,
      rawText,
      normalizedText,
      attachments,
      untrustedSource,
      blocked: true,
      blockCode,
      blockReason,
      injectionFindings: [],
    };
  }
}
