import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Public } from '../../common/decorators/public.decorator';
import { ServiceTokenGuard } from '../../common/guards/service-token.guard';
import { resolveEnterpriseAgentStatus } from './enterprise-agent-status';
import { EnterpriseAgentRegistry } from './enterprise-agent.registry';
import type { EnterpriseAgentAuditContext } from './enterprise-agent.registry';
import { IamService } from '../iam/iam.service';
import type {
  EnterpriseAgentRoleFamily,
  EnterpriseAgentVisibility,
} from './enterprise-agent.types';

interface AdminAuditBody {
  actorUserId?: unknown;
  requestId?: unknown;
}

const AGENT_ROLE_FAMILIES = new Set<EnterpriseAgentRoleFamily>([
  'generic',
  'prod_dev',
  'ecommerce',
  'data',
  'ops',
]);
const AGENT_VISIBILITIES = new Set<EnterpriseAgentVisibility>([
  'tenant',
  'private',
]);

function readRequiredText(value: unknown, name: string, maxLength: number) {
  if (
    typeof value !== 'string' ||
    value.trim().length === 0 ||
    value.trim().length > maxLength
  ) {
    throw new BadRequestException(
      `${name} must contain 1 to ${maxLength} characters`,
    );
  }
  return value.trim();
}

function readAliases(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 20) {
    throw new BadRequestException(
      'aliases must be an array of at most 20 strings',
    );
  }
  return value.map((item, index) =>
    readRequiredText(item, `aliases[${index}]`, 160),
  );
}

function auditContext(body: AdminAuditBody): EnterpriseAgentAuditContext {
  const actorUserId = body.actorUserId;
  const requestId = body.requestId;
  if (
    actorUserId !== undefined &&
    (typeof actorUserId !== 'string' ||
      actorUserId.trim().length === 0 ||
      actorUserId.trim().length > 64)
  ) {
    throw new BadRequestException('actorUserId is invalid');
  }
  if (
    requestId !== undefined &&
    (typeof requestId !== 'string' || requestId.trim().length > 128)
  ) {
    throw new BadRequestException('requestId is invalid');
  }
  return {
    actorUserId:
      typeof actorUserId === 'string' ? actorUserId.trim() : 'admin-backend',
    ...(typeof requestId === 'string' && requestId.trim()
      ? { requestId: requestId.trim() }
      : {}),
  };
}

function readReference(
  value: unknown,
  field: string,
  maxLength = 256,
): string | undefined {
  if (value === undefined) return undefined;
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > maxLength ||
    !/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/.test(value)
  ) {
    throw new BadRequestException(
      `${field} must be a safe reference identifier`,
    );
  }
  return value;
}

function readReferenceList(
  value: unknown,
  field: string,
): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 128) {
    throw new BadRequestException(
      `${field} must be an array of at most 128 references`,
    );
  }
  return value.map((item, index) => {
    const reference = readReference(item, `${field}[${index}]`);
    if (!reference)
      throw new BadRequestException(`${field}[${index}] is required`);
    return reference;
  });
}

/** Internal Admin API bridge. RAG owns durable definitions and their audit trail. */
@Public()
@Controller('rag/admin/enterprise-agents')
@UseGuards(ServiceTokenGuard)
export class EnterpriseAgentsAdminController {
  constructor(
    private readonly agents: EnterpriseAgentRegistry,
    private readonly iam: IamService,
  ) {}

  private resolveTenant(tenantId?: string): string {
    const next = tenantId?.trim();
    if (next && next.length > 64) {
      throw new BadRequestException('tenantId must be 64 characters or fewer');
    }
    return next || 'legacy';
  }

  @Post()
  async create(
    @Query('tenantId') tenantId: string | undefined,
    @Body() body: Record<string, unknown> & AdminAuditBody,
  ) {
    const tenant = this.resolveTenant(tenantId);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException(
        'agent definition payload must be an object',
      );
    }
    const agentId = readRequiredText(body.agentId, 'agentId', 128);
    if (!/^[a-z][a-z0-9._-]*$/.test(agentId)) {
      throw new BadRequestException(
        'agentId must start with a lowercase letter and contain only lowercase letters, numbers, dot, underscore, or dash',
      );
    }
    const roleFamily = body.roleFamily;
    if (
      typeof roleFamily !== 'string' ||
      !AGENT_ROLE_FAMILIES.has(roleFamily as EnterpriseAgentRoleFamily)
    ) {
      throw new BadRequestException('roleFamily is invalid');
    }
    const visibility = body.visibility;
    if (
      typeof visibility !== 'string' ||
      !AGENT_VISIBILITIES.has(visibility as EnterpriseAgentVisibility)
    ) {
      throw new BadRequestException('visibility is invalid');
    }
    if (body.orgUnitId !== undefined) {
      throw new BadRequestException(
        'orgUnitId cannot be set until organization access management is available',
      );
    }
    const created = await this.agents.createAgent({
      tenantId: tenant,
      agentId,
      roleFamily: roleFamily as EnterpriseAgentRoleFamily,
      jobTitle: readRequiredText(body.jobTitle, 'jobTitle', 160),
      displayName: readRequiredText(body.displayName, 'displayName', 160),
      aliases: readAliases(body.aliases),
      visibility: visibility as EnterpriseAgentVisibility,
      ...auditContext(body),
    });
    return { storage: 'database', ...created };
  }

  @Get()
  async list(
    @Query('tenantId') tenantId?: string,
    @Query('q') q?: string,
    @Query('enabledOnly') enabledOnly?: string,
  ) {
    const tenant = this.resolveTenant(tenantId);
    const definitions = await this.agents.listDefinitions(tenant, {
      q,
      enabledOnly: enabledOnly === 'true' || enabledOnly === '1',
    });
    const items = await Promise.all(
      definitions.map(async (definition) => {
        let version = null as Awaited<
          ReturnType<EnterpriseAgentRegistry['getPublishedVersion']>
        > | null;
        try {
          version = await this.agents.getPublishedVersion(
            tenant,
            definition.agentId,
          );
        } catch (error) {
          if (!(error instanceof NotFoundException)) throw error;
        }
        const status = resolveEnterpriseAgentStatus({
          enabled: definition.enabled,
        });
        return { definition, version, status };
      }),
    );
    return {
      storage: 'database',
      persistence: 'durable',
      tenantId: tenant,
      items,
    };
  }

  @Get(':agentId')
  async get(
    @Param('agentId') agentId: string,
    @Query('tenantId') tenantId?: string,
  ) {
    const tenant = this.resolveTenant(tenantId);
    const definition = await this.agents.getDefinition(tenant, agentId);
    const version = await this.agents.getPublishedVersion(tenant, agentId);
    return { storage: 'database', definition, version };
  }

  @Get(':agentId/versions')
  async listVersions(
    @Param('agentId') agentId: string,
    @Query('tenantId') tenantId?: string,
    @Query('limit') limit?: string,
  ) {
    const tenant = this.resolveTenant(tenantId);
    const parsedLimit = limit === undefined ? 50 : Number(limit);
    if (
      !Number.isInteger(parsedLimit) ||
      parsedLimit < 1 ||
      parsedLimit > 100
    ) {
      throw new BadRequestException(
        'limit must be an integer between 1 and 100',
      );
    }
    const versions = await this.agents.listVersions(
      tenant,
      agentId,
      parsedLimit,
    );
    return {
      storage: 'database',
      agentId,
      currentVersion: versions[0]?.version ?? null,
      items: versions,
    };
  }

  @Get(':agentId/access')
  async listAgentAccess(
    @Param('agentId') agentId: string,
    @Query('tenantId') tenantId?: string,
    @Query('q') q?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    const tenant = this.resolveTenant(tenantId);
    const normalizedQuery = q?.trim();
    const normalizedCursor = cursor?.trim();
    if (normalizedQuery && normalizedQuery.length > 120) {
      throw new BadRequestException('q must be 120 characters or fewer');
    }
    if (normalizedCursor && normalizedCursor.length > 64) {
      throw new BadRequestException('cursor must be 64 characters or fewer');
    }
    const parsedLimit = limit === undefined ? 20 : Number(limit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 100) {
      throw new BadRequestException('limit must be an integer between 1 and 100');
    }
    // Verify visibility before querying or exposing tenant membership data.
    await this.agents.listGrantedUserIds(tenant, agentId, []);
    const page = await this.iam.listActiveTenantMembers(tenant, {
      q: normalizedQuery,
      cursor: normalizedCursor,
      limit: parsedLimit,
    });
    const granted = new Set(
      await this.agents.listGrantedUserIds(
        tenant,
        agentId,
        page.items.map((item) => item.userId),
      ),
    );
    const activePageIds = new Set(page.items.map((item) => item.userId));
    const inactiveGrants = await this.iam.listTenantMemberStates(
      tenant,
      (await this.agents.listAllGrantedUserIds(tenant, agentId)).filter(
        (userId) => !activePageIds.has(userId),
      ),
    );
    return {
      storage: 'database',
      tenantId: tenant,
      agentId,
      items: page.items.map((member) => ({
        ...member,
        granted: granted.has(member.userId),
        active: true,
      })),
      inactiveGrants: inactiveGrants
        .filter((member) => !member.active)
        .map((member) => ({ ...member, granted: true })),
      nextCursor: page.nextCursor,
    };
  }

  @Patch(':agentId/access/:userId')
  async setAgentUserAccess(
    @Param('agentId') agentId: string,
    @Param('userId') userId: string,
    @Query('tenantId') tenantId: string | undefined,
    @Body() body: { granted?: unknown } & AdminAuditBody,
  ) {
    const tenant = this.resolveTenant(tenantId);
    const subjectId = readRequiredText(userId, 'userId', 64);
    if (typeof body?.granted !== 'boolean') {
      throw new BadRequestException('granted must be a boolean');
    }
    await this.agents.listGrantedUserIds(tenant, agentId, []);
    // Revoke must remain available after an employee is suspended or removed.
    if (
      body.granted &&
      !(await this.iam.isActiveTenantMember(subjectId, tenant))
    ) {
      throw new NotFoundException('active tenant member not found');
    }
    if (body.granted) {
      await this.agents.grantAgent(
        tenant,
        subjectId,
        agentId,
        auditContext(body),
      );
    } else {
      await this.agents.revokeAgent(
        tenant,
        subjectId,
        agentId,
        auditContext(body),
      );
    }
    return {
      storage: 'database',
      tenantId: tenant,
      agentId,
      userId: subjectId,
      granted: body.granted,
    };
  }

  @Get(':agentId/project-bindings')
  async listProjectBindings(
    @Param('agentId') agentId: string,
    @Query('tenantId') tenantId?: string,
  ) {
    const tenant = this.resolveTenant(tenantId);
    return {
      storage: 'database',
      agentId,
      items: await this.agents.listProjectBindingOptions(tenant, agentId),
    };
  }

  @Patch(':agentId/project-bindings/:projectId')
  async setProjectBinding(
    @Param('agentId') agentId: string,
    @Param('projectId') projectId: string,
    @Query('tenantId') tenantId: string | undefined,
    @Body() body: { enabled?: unknown } & AdminAuditBody,
  ) {
    const tenant = this.resolveTenant(tenantId);
    if (!projectId.trim() || projectId.length > 64) {
      throw new BadRequestException(
        'projectId must contain 1 to 64 characters',
      );
    }
    if (typeof body?.enabled !== 'boolean') {
      throw new BadRequestException('enabled must be a boolean');
    }
    const binding = await this.agents.setProjectBinding({
      tenantId: tenant,
      projectId,
      agentId,
      enabled: body.enabled,
      ...auditContext(body),
    });
    return {
      storage: 'database',
      agentId,
      binding,
    };
  }

  @Post(':agentId/rollback')
  async rollback(
    @Param('agentId') agentId: string,
    @Query('tenantId') tenantId: string | undefined,
    @Body() body: { version?: unknown } & AdminAuditBody,
  ) {
    const tenant = this.resolveTenant(tenantId);
    if (
      typeof body?.version !== 'number' ||
      !Number.isInteger(body.version) ||
      body.version < 1
    ) {
      throw new BadRequestException('version must be a positive integer');
    }
    const version = await this.agents.rollbackVersion(
      tenant,
      agentId,
      body.version,
      auditContext(body),
    );
    return {
      storage: 'database',
      agentId,
      sourceVersion: body.version,
      version,
      definition: await this.agents.getDefinition(tenant, agentId),
    };
  }

  @Patch(':agentId/enabled')
  async setEnabled(
    @Param('agentId') agentId: string,
    @Query('tenantId') tenantId: string | undefined,
    @Body() body: { enabled?: unknown } & AdminAuditBody,
  ) {
    const tenant = this.resolveTenant(tenantId);
    if (typeof body?.enabled !== 'boolean') {
      throw new BadRequestException('enabled must be a boolean');
    }
    await this.agents.setEnabled(
      tenant,
      agentId,
      body.enabled,
      auditContext(body),
    );
    return {
      agentId,
      enabled: body.enabled,
      definition: await this.agents.getDefinition(tenant, agentId),
    };
  }

  @Post(':agentId/publish')
  async publish(
    @Param('agentId') agentId: string,
    @Query('tenantId') tenantId: string | undefined,
    @Body()
    body: {
      version?: unknown;
      promptRef?: unknown;
      modelRef?: unknown;
      runtimeRef?: unknown;
      skillRefs?: unknown;
      knowledgeBaseRefs?: unknown;
      toolRefs?: unknown;
      approvalPolicyRef?: unknown;
      budgetPolicyRef?: unknown;
      evalSuiteRef?: unknown;
    } & AdminAuditBody,
  ) {
    const tenant = this.resolveTenant(tenantId);
    const current = await this.agents.getPublishedVersion(tenant, agentId);
    if (
      body?.version !== undefined &&
      (typeof body.version !== 'number' || !Number.isInteger(body.version))
    ) {
      throw new BadRequestException('version must be an integer');
    }
    const published = await this.agents.publishVersion(
      {
        tenantId: tenant,
        agentId,
        version: body.version ?? current.version + 1,
        promptRef:
          readReference(body.promptRef, 'promptRef') ?? current.promptRef,
        modelRef: readReference(body.modelRef, 'modelRef') ?? current.modelRef,
        runtimeRef:
          readReference(body.runtimeRef, 'runtimeRef') ?? current.runtimeRef,
        skillRefs:
          readReferenceList(body.skillRefs, 'skillRefs') ?? current.skillRefs,
        knowledgeBaseRefs:
          readReferenceList(body.knowledgeBaseRefs, 'knowledgeBaseRefs') ??
          current.knowledgeBaseRefs,
        toolRefs:
          readReferenceList(body.toolRefs, 'toolRefs') ?? current.toolRefs,
        approvalPolicyRef:
          readReference(body.approvalPolicyRef, 'approvalPolicyRef', 128) ??
          current.approvalPolicyRef,
        budgetPolicyRef:
          readReference(body.budgetPolicyRef, 'budgetPolicyRef', 128) ??
          current.budgetPolicyRef,
        evalSuiteRef:
          readReference(body.evalSuiteRef, 'evalSuiteRef', 128) ??
          current.evalSuiteRef,
      },
      auditContext(body),
    );
    return {
      storage: 'database',
      definition: await this.agents.getDefinition(tenant, agentId),
      version: published,
    };
  }
}
