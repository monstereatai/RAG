import { Injectable, Optional } from '@nestjs/common';
import {
  ToolExecutionPolicyService,
  type ToolExecutionContext,
  type ToolPolicyDecision,
} from '../../tools/tool-execution-policy.service';
import { IamService } from '../iam/iam.service';

export interface EffectiveAuthorizationInput {
  userId: string;
  tenantId: string;
  /** IAM permission required for the employee (∩). */
  requiredPermission?: string;
  /** Agent / role identity attempting the action (informational scope). */
  agentId?: string;
  /** Allowed agent IDs for this user; empty means no agent gate. */
  authorizedAgentIds?: string[];
  /** Project / group membership gate. */
  projectId?: string;
  authorizedProjectIds?: string[];
  groupId?: string;
  authorizedGroupIds?: string[];
  /** Tool execution gate. */
  toolName?: string;
  toolContext?: ToolExecutionContext;
}

export interface EffectiveAuthorizationDecision {
  allowed: boolean;
  reason: string;
  employeeAllowed: boolean;
  agentAllowed: boolean;
  projectAllowed: boolean;
  groupAllowed: boolean;
  tool?: ToolPolicyDecision;
  /** Effective scope after ∩ — never wider than inputs. */
  effectiveScope: {
    tenantId: string;
    userId: string;
    agentId?: string;
    projectId?: string;
    groupId?: string;
    toolName?: string;
  };
}

/**
 * O03.01 — employee ∩ agent ∩ project/group ∩ tool policy.
 * Deny-by-default when a gate is present and fails.
 */
@Injectable()
export class EffectiveAuthorizationService {
  constructor(
    private readonly iam: IamService,
    @Optional() private readonly toolPolicy?: ToolExecutionPolicyService,
  ) {}

  async authorize(
    input: EffectiveAuthorizationInput,
  ): Promise<EffectiveAuthorizationDecision> {
    const userId = input.userId.trim();
    const tenantId = input.tenantId.trim() || 'legacy';
    const effectiveScope: EffectiveAuthorizationDecision['effectiveScope'] = {
      tenantId,
      userId,
      agentId: input.agentId?.trim() || undefined,
      projectId: input.projectId?.trim() || undefined,
      groupId: input.groupId?.trim() || undefined,
      toolName: input.toolName?.trim() || undefined,
    };

    let employeeAllowed = true;
    if (input.requiredPermission?.trim()) {
      employeeAllowed = await this.iam.hasPermission(
        userId,
        input.requiredPermission.trim(),
        tenantId,
      );
    }

    let agentAllowed = true;
    if (input.agentId?.trim() && input.authorizedAgentIds) {
      agentAllowed = input.authorizedAgentIds.includes(input.agentId.trim());
    }

    let projectAllowed = true;
    if (input.projectId?.trim() && input.authorizedProjectIds) {
      projectAllowed = input.authorizedProjectIds.includes(
        input.projectId.trim(),
      );
    }

    let groupAllowed = true;
    if (input.groupId?.trim() && input.authorizedGroupIds) {
      groupAllowed = input.authorizedGroupIds.includes(input.groupId.trim());
    }

    let tool: ToolPolicyDecision | undefined;
    if (input.toolName?.trim()) {
      if (!this.toolPolicy) {
        tool = {
          allowed: false,
          requiresApproval: false,
          reason: '工具策略服务不可用，默认拒绝。',
        };
      } else {
        tool = this.toolPolicy.decide(
          input.toolName.trim(),
          input.toolContext ?? { mode: 'auto', tenantId },
        );
      }
    }

    const toolAllowed = tool ? tool.allowed : true;
    const allowed =
      employeeAllowed &&
      agentAllowed &&
      projectAllowed &&
      groupAllowed &&
      toolAllowed;

    const reason = !employeeAllowed
      ? `员工缺少权限 ${input.requiredPermission}`
      : !agentAllowed
        ? `无权调度 Agent ${input.agentId}`
        : !projectAllowed
          ? `无权访问项目 ${input.projectId}`
          : !groupAllowed
            ? `无权访问群 ${input.groupId}`
            : tool && !tool.allowed
              ? tool.reason
              : '有效授权通过';

    return {
      allowed,
      reason,
      employeeAllowed,
      agentAllowed,
      projectAllowed,
      groupAllowed,
      tool,
      effectiveScope,
    };
  }
}
