import {
  Body,
  Controller,
  Get,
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

/**
 * C04 — admin read/write over the in-memory EnterpriseAgentRegistry.
 * Persistence migration remains gated; this surface is honest about process-local state.
 */
@Public()
@Controller('rag/admin/enterprise-agents')
@UseGuards(ServiceTokenGuard)
export class EnterpriseAgentsAdminController {
  constructor(private readonly agents: EnterpriseAgentRegistry) {}

  private resolveTenant(tenantId?: string): string {
    const next = tenantId?.trim();
    return next || 'legacy';
  }

  @Get()
  list(
    @Query('tenantId') tenantId?: string,
    @Query('q') q?: string,
    @Query('enabledOnly') enabledOnly?: string,
  ) {
    const tenant = this.resolveTenant(tenantId);
    const definitions = this.agents.listDefinitions(tenant, {
      q,
      enabledOnly: enabledOnly === 'true' || enabledOnly === '1',
    });
    const items = definitions.map((definition) => {
      let version = null as ReturnType<
        EnterpriseAgentRegistry['getPublishedVersion']
      > | null;
      try {
        version = this.agents.getPublishedVersion(tenant, definition.agentId);
      } catch {
        version = null;
      }
      // D06 — no fake heartbeat; load stays unknown until task/heartbeat signals exist.
      const status = resolveEnterpriseAgentStatus({
        enabled: definition.enabled,
      });
      return { definition, version, status };
    });
    return {
      storage: 'process-memory',
      persistence: 'pending-migration',
      tenantId: tenant,
      items,
    };
  }

  @Get(':agentId')
  get(
    @Param('agentId') agentId: string,
    @Query('tenantId') tenantId?: string,
  ) {
    const tenant = this.resolveTenant(tenantId);
    const definition = this.agents.getDefinition(tenant, agentId);
    const version = this.agents.getPublishedVersion(tenant, agentId);
    return { storage: 'process-memory', definition, version };
  }

  @Patch(':agentId/enabled')
  setEnabled(
    @Param('agentId') agentId: string,
    @Query('tenantId') tenantId: string | undefined,
    @Body() body: { enabled?: unknown },
  ) {
    const tenant = this.resolveTenant(tenantId);
    const enabled = body?.enabled === true || body?.enabled === 'true';
    this.agents.setEnabled(tenant, agentId, enabled);
    return {
      agentId,
      enabled,
      definition: this.agents.getDefinition(tenant, agentId),
    };
  }

  @Post(':agentId/publish')
  publish(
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
    },
  ) {
    const tenant = this.resolveTenant(tenantId);
    const current = this.agents.getPublishedVersion(tenant, agentId);
    const nextVersion =
      typeof body?.version === 'number' && Number.isFinite(body.version)
        ? Math.max(1, Math.floor(body.version))
        : current.version + 1;
    const asStringList = (value: unknown, fallback: string[]): string[] =>
      Array.isArray(value)
        ? value.filter((item): item is string => typeof item === 'string')
        : fallback;
    const asString = (value: unknown, fallback: string): string =>
      typeof value === 'string' && value.trim() ? value.trim() : fallback;

    const published = this.agents.publishVersion({
      tenantId: tenant,
      agentId,
      version: nextVersion,
      promptRef: asString(body?.promptRef, current.promptRef ?? ''),
      modelRef: asString(body?.modelRef, current.modelRef ?? ''),
      runtimeRef: asString(body?.runtimeRef, current.runtimeRef ?? ''),
      skillRefs: asStringList(body?.skillRefs, current.skillRefs),
      knowledgeBaseRefs: asStringList(
        body?.knowledgeBaseRefs,
        current.knowledgeBaseRefs,
      ),
      toolRefs: asStringList(body?.toolRefs, current.toolRefs),
      approvalPolicyRef: asString(
        body?.approvalPolicyRef,
        current.approvalPolicyRef ?? '',
      ),
      budgetPolicyRef: asString(
        body?.budgetPolicyRef,
        current.budgetPolicyRef ?? '',
      ),
      evalSuiteRef: asString(body?.evalSuiteRef, current.evalSuiteRef ?? ''),
    });
    return {
      storage: 'process-memory',
      definition: this.agents.getDefinition(tenant, agentId),
      version: published,
    };
  }
}
