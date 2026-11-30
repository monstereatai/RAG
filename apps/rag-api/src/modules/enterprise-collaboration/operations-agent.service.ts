import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, In } from 'typeorm';
import { z } from 'zod';
import { AgentActionEntity } from '../../providers/db/entities/agent-action.entity';
import { AgentRunEntity } from '../../providers/db/entities/agent-run.entity';
import { AgentTaskEntity } from '../../providers/db/entities/agent-task.entity';
import {
  BusinessProjectLinks,
  CollaborationGroupMessages,
} from '../../providers/db/entities/enterprise-collaboration.entity';
import { KnowledgeBaseProfileEntity } from '../../providers/db/entities/knowledge-base-profile.entity';
import { BusinessProjectsService } from './business-projects.service';
import {
  CollaborationAccessService,
  type CollaborationActor,
} from './collaboration-access.service';
import { resourceId } from './collaboration.dto';
import { CollaborationGroupsService } from './collaboration-groups.service';
import {
  availability,
  collect,
  operationsLogLevel,
  operationsSourceInput,
  type OperationsToolResult,
  type OperationsSource,
} from './operations-observability';
import {
  buildOperationsReport,
  type OperationsDiagnosticReport,
} from './operations-diagnostic-report';

export const operationsDiagnosticRoute = 'project_operations';
const route = operationsDiagnosticRoute;
const alertShareRoute = 'project_ops_alert_share';
export const evidenceIdInput = z.string().regex(/^[a-f0-9]{64}$/);
export const operationsAlertShareInput = z
  .object({ groupId: resourceId })
  .strict();
const storedAlertShare = z
  .object({
    groupId: resourceId,
    projectId: resourceId,
    evidenceId: evidenceIdInput,
    messageId: resourceId,
    ownerUserId: resourceId,
  })
  .strict();
const isoDateTime = z.string().datetime({ offset: true }).max(40);
const maxWindowMs = 86_400_000;
const maxFutureSkewMs = 300_000;

export const operationsDiagnosticInput = z
  .object({
    sourceId: resourceId,
    from: isoDateTime,
    to: isoDateTime,
    traceId: z
      .string()
      .regex(/^[a-fA-F0-9]{32}$/)
      .optional(),
    metric: z
      .string()
      .regex(/^[a-zA-Z_:][a-zA-Z0-9_:]{0,127}$/)
      .optional(),
    logLevel: operationsLogLevel.optional(),
  })
  .strict();

type DiagnosticInput = z.infer<typeof operationsDiagnosticInput>;
type ObservationResults = Awaited<ReturnType<typeof collect>>;
type StoredObservation = {
  tools: ObservationResults;
  report: OperationsDiagnosticReport;
};
type LegacyObservation = Record<
  'logs' | 'traces' | 'metrics',
  OperationsToolResult
>;
const scopeDigest = (source: OperationsSource) =>
  createHash('sha256').update(JSON.stringify(source)).digest('hex');

function legacyScopeDigest(source: OperationsSource) {
  const observer = source.openObserve;
  const prometheus = source.prometheus;
  return scopeDigest({
    ...source,
    openObserve: observer && {
      baseUrl: observer.baseUrl,
      credentialEnv: observer.credentialEnv,
      organization: observer.organization,
      logsStream: observer.logsStream,
      tracesStream: observer.tracesStream,
    },
    prometheus: prometheus && {
      baseUrl: prometheus.baseUrl,
      credentialEnv: prometheus.credentialEnv,
      metricNames: prometheus.metricNames,
    },
  });
}
const recordedScope = operationsDiagnosticInput.extend({
  revision: z.string().length(64),
  service: z.string(),
  environment: z.string(),
});

@Injectable()
export class OperationsAgentService {
  private readonly running = new Set<string>();

  constructor(
    private readonly db: DataSource,
    private readonly config: ConfigService,
    private readonly projects: BusinessProjectsService,
    private readonly access: CollaborationAccessService,
    private readonly groups: CollaborationGroupsService,
  ) {}

  private readonly credential = (name: string) => this.config.get<string>(name);

  async profile(actor: CollaborationActor, projectId: string) {
    const project = await this.requireProject(actor, projectId);
    const sources = this.sources(actor, projectId);
    const knowledgeIds = [
      ...new Set(
        sources.flatMap(({ knowledgeBaseId }) =>
          knowledgeBaseId ? [knowledgeBaseId] : [],
        ),
      ),
    ];
    const knowledge = knowledgeIds.length
      ? await this.db.manager.find(KnowledgeBaseProfileEntity, {
          where: {
            id: In(knowledgeIds),
            tenantId: actor.tenantId,
            status: 'enabled',
          },
          select: { id: true, name: true },
        })
      : [];
    return {
      id: route,
      name: '运维 Agent',
      canRun: project.status === 'active',
      sources: sources.map((source) => ({
        id: source.id,
        label: source.label,
        service: source.service,
        environment: source.environment,
        knowledgeBase: knowledge.find(
          ({ id }) => id === source.knowledgeBaseId,
        ),
        runbookLinks: source.runbookLinks ?? [],
        tools: availability(source, this.credential),
        metricNames: source.prometheus?.metricNames ?? [],
      })),
    };
  }

  async run(
    actor: CollaborationActor,
    projectId: string,
    input: DiagnosticInput,
  ) {
    await this.requireProject(actor, projectId, true);
    const source = this.source(actor, projectId, input.sourceId);
    const from = Date.parse(input.from);
    const to = Date.parse(input.to);
    if (
      !Number.isFinite(from) ||
      !Number.isFinite(to) ||
      to <= from ||
      to - from > maxWindowMs ||
      to > Date.now() + maxFutureSkewMs
    )
      throw new BadRequestException('诊断时间范围须为有效的 24 小时内窗口');
    if (input.metric && !source.prometheus?.metricNames.includes(input.metric))
      throw new BadRequestException('指标未获授权');
    if (input.traceId && /^0+$/.test(input.traceId))
      throw new BadRequestException('Trace ID 无效');

    const key = JSON.stringify([actor.tenantId, actor.userId, projectId]);
    if (this.running.has(key))
      throw new ConflictException('此项目已有诊断正在执行');
    this.running.add(key);
    try {
      return await this.execute(actor, projectId, source, {
        ...input,
        from: new Date(from).toISOString(),
        to: new Date(to).toISOString(),
        traceId: input.traceId?.toLowerCase(),
        service: source.service,
        environment: source.environment,
      });
    } finally {
      this.running.delete(key);
    }
  }

  async receipt(actor: CollaborationActor, projectId: string, runId: string) {
    return this.readReceipt(actor, projectId, runId, actor.userId);
  }

  private async readReceipt(
    actor: CollaborationActor,
    projectId: string,
    runId: string,
    ownerUserId: string,
  ) {
    await this.requireProject(actor, projectId);
    const scope = { tenantId: actor.tenantId, threadId: projectId };
    const run = await this.db.manager.findOneBy(AgentRunEntity, {
      id: runId,
      ...scope,
      userId: ownerUserId,
      route,
    });
    if (!run) throw new NotFoundException('找不到运维诊断记录');
    const [task, action] = await Promise.all([
      this.db.manager.findOneBy(AgentTaskEntity, {
        runId,
        ...scope,
        role: route,
        ownerUserId,
      }),
      this.db.manager.findOneBy(AgentActionEntity, {
        runId,
        tenantId: actor.tenantId,
        name: route,
      }),
    ]);
    if (!task || !action?.input || !action.output)
      throw new NotFoundException('找不到已完成的诊断回执');
    const { revision, ...record } = recordedScope.parse(
      JSON.parse(action.input),
    );
    const source = this.source(actor, projectId, record.sourceId);
    const stored = JSON.parse(action.output) as
      | StoredObservation
      | LegacyObservation;
    const current = 'tools' in stored;
    const oldObserver = source.openObserve && {
      ...source.openObserve,
      logsSummary: undefined,
    };
    const trustedRevision = current
      ? [
          scopeDigest(source),
          scopeDigest({ ...source, openObserve: oldObserver }),
        ]
      : [legacyScopeDigest(source)];
    if (!trustedRevision.includes(revision))
      throw new NotFoundException('找不到该来源范围下的诊断回执');
    return {
      projectId,
      runId,
      taskId: task.id,
      queriedAt: run.finishedAt?.toISOString(),
      ...record,
      ...(current ? stored : { tools: stored, report: null }),
    };
  }

  async evidence(
    actor: CollaborationActor,
    projectId: string,
    runId: string,
    evidenceId: string,
  ) {
    const receipt = await this.receipt(actor, projectId, runId);
    const entry = receipt.report?.evidence.find(({ id }) => id === evidenceId);
    if (!entry) throw new NotFoundException('找不到对应的诊断证据');
    return entry;
  }

  async task(actor: CollaborationActor, projectId: string, taskId: string) {
    await this.requireProject(actor, projectId);
    const task = await this.db.manager.findOneBy(AgentTaskEntity, {
      id: taskId,
      tenantId: actor.tenantId,
      threadId: projectId,
      ownerUserId: actor.userId,
      role: route,
    });
    if (
      !task?.runId ||
      !(await this.db.manager.existsBy(BusinessProjectLinks, {
        tenantId: actor.tenantId,
        projectId,
        resourceType: 'task',
        resourceId: taskId,
      }))
    )
      throw new NotFoundException('找不到该项目的诊断任务');
    await this.receipt(actor, projectId, task.runId);
    return { runId: task.runId };
  }

  async shareAlert(
    actor: CollaborationActor,
    projectId: string,
    runId: string,
    evidenceId: string,
    groupId: string,
  ) {
    await this.requireProject(actor, projectId, true);
    const evidence = await this.evidence(actor, projectId, runId, evidenceId);
    if (evidence.kind !== 'alert')
      throw new BadRequestException('仅可分享已保存的 firing 告警');
    const revision = scopeDigest(
      this.source(actor, projectId, evidence.sourceId),
    );
    const shareId = createHash('sha256')
      .update(
        JSON.stringify([actor.tenantId, projectId, groupId, runId, evidenceId]),
      )
      .digest('hex');
    const link =
      '/?' +
      new URLSearchParams({
        collaborationProject: projectId,
        operationsAlert: shareId,
        operationsGroup: groupId,
      }).toString();
    const message = await this.groups.sendMessage(
      actor,
      groupId,
      {
        projectId,
        mentions: [],
        attachmentRefs: [],
        idempotencyKey: 'operations-alert:' + shareId,
        content: `运维告警 · ${evidence.alertName}\n${evidence.service} · ${evidence.environment} · ${evidence.timestamp}\n${link}`,
      },
      () => {
        if (
          scopeDigest(this.source(actor, projectId, evidence.sourceId)) !==
          revision
        )
          throw new NotFoundException('诊断数据源授权已更新');
        return Promise.resolve();
      },
      async (manager, messageId) => {
        const identity = {
          id: shareId,
          tenantId: actor.tenantId,
          runId,
          name: alertShareRoute,
        };
        if (await manager.existsBy(AgentActionEntity, identity)) return;
        await manager.insert(AgentActionEntity, {
          ...identity,
          actionType: 'share',
          status: 'success',
          input: JSON.stringify({
            groupId,
            projectId,
            evidenceId,
            messageId,
            ownerUserId: actor.userId,
          }),
        });
      },
    );
    return { message, link };
  }

  async sharedAlert(
    actor: CollaborationActor,
    projectId: string,
    shareId: string,
    groupId: string,
  ) {
    await this.requireProject(actor, projectId);
    const manager = this.db.manager;
    await this.groups.authorize(manager, actor, groupId);
    const action = await manager.findOneBy(AgentActionEntity, {
      id: shareId,
      tenantId: actor.tenantId,
      name: alertShareRoute,
    });
    if (!action?.input) throw new NotFoundException('找不到该群的诊断告警');
    const share = storedAlertShare.parse(JSON.parse(action.input));
    const projectScope = { tenantId: actor.tenantId, projectId };
    if (
      share.projectId !== projectId ||
      share.groupId !== groupId ||
      !(await manager.existsBy(BusinessProjectLinks, {
        ...projectScope,
        resourceType: 'group',
        resourceId: groupId,
      })) ||
      !(await manager.existsBy(BusinessProjectLinks, {
        ...projectScope,
        resourceType: 'group_message',
        resourceId: share.messageId,
      })) ||
      !(await manager.existsBy(CollaborationGroupMessages, {
        tenantId: actor.tenantId,
        groupId,
        id: share.messageId,
        senderId: share.ownerUserId,
      }))
    )
      throw new NotFoundException('找不到该群的诊断告警');
    const receipt = await this.readReceipt(
      actor,
      projectId,
      action.runId,
      share.ownerUserId,
    );
    const evidence = receipt.report?.evidence.find(
      ({ id }) => id === share.evidenceId,
    );
    if (evidence?.kind !== 'alert')
      throw new NotFoundException('找不到该群的诊断告警');
    const { runId, sourceId, service, environment, from, to, queriedAt } =
      receipt;
    return {
      projectId,
      runId,
      sourceId,
      service,
      environment,
      from,
      to,
      queriedAt,
      evidence,
    };
  }

  private async execute(
    actor: CollaborationActor,
    projectId: string,
    source: OperationsSource,
    input: Omit<z.infer<typeof recordedScope>, 'revision'>,
    scheduled?: { runId: string; taskId: string; lease: string },
  ) {
    const runId = scheduled?.runId ?? randomUUID();
    const taskId = scheduled?.taskId ?? randomUUID();
    const revision = scopeDigest(source);
    const startedAt = Date.now();
    const scope = { tenantId: actor.tenantId, threadId: projectId };
    if (!scheduled)
      await this.db.transaction(async (manager) => {
        await manager.insert(AgentRunEntity, {
          ...scope,
          id: runId,
          userId: actor.userId,
          mode: 'agentic',
          route,
          status: 'running',
          maxSteps: 1,
          maxToolCalls: 5,
          maxDelegations: 0,
        });
        await manager.insert(AgentTaskEntity, {
          ...scope,
          id: taskId,
          runId,
          ownerUserId: actor.userId,
          role: route,
          title: '运维诊断',
          status: 'running',
        });
        await manager.insert(BusinessProjectLinks, [
          {
            id: randomUUID(),
            projectId,
            tenantId: actor.tenantId,
            resourceType: 'run',
            resourceId: runId,
          },
          {
            id: randomUUID(),
            projectId,
            tenantId: actor.tenantId,
            resourceType: 'task',
            resourceId: taskId,
          },
        ]);
      });

    let tools: ObservationResults;
    try {
      tools = await collect(
        source,
        { from: input.from, to: input.to },
        {
          traceId: input.traceId,
          metric: input.metric,
          logLevel: input.logLevel,
        },
        this.credential,
      );
    } catch {
      const failed = { status: 'failed', code: 'diagnostic_failed' } as const;
      tools = {
        logs: failed,
        traces: failed,
        metrics: failed,
        alerts: failed,
        changes: failed,
      };
    }

    const report = buildOperationsReport(tools);
    const results = Object.values(tools);
    const finishedAt = new Date();
    const status = results.some(({ status }) => status === 'completed')
      ? 'completed'
      : 'failed';
    const errorMessage = status === 'failed' ? 'diagnostic_unavailable' : null;
    await this.db.transaction(async (manager) => {
      if (scheduled) {
        const current = await manager.findOne(AgentRunEntity, {
          where: {
            id: runId,
            ...scope,
            status: 'running',
            currentNode: scheduled.lease,
          },
          lock: { mode: 'pessimistic_write' },
        });
        if (!current) throw new ConflictException('调查任务租约已变更');
      }
      await manager.insert(AgentActionEntity, {
        id: randomUUID(),
        runId,
        tenantId: actor.tenantId,
        name: route,
        actionType: 'tool',
        status: status === 'completed' ? 'success' : 'failed',
        input: JSON.stringify({ ...input, revision }),
        output: JSON.stringify({ tools, report }),
        durationMs: finishedAt.getTime() - startedAt,
      });
      await manager.update(
        AgentRunEntity,
        { id: runId, ...scope },
        {
          status,
          errorMessage,
          finishedAt,
          actionCount: 1,
          ...(scheduled ? { currentNode: null } : {}),
          toolCallCount: results.filter(
            ({ status }) => status === 'completed' || status === 'failed',
          ).length,
        },
      );
      await manager.update(
        AgentTaskEntity,
        { id: taskId, ...scope },
        { status, errorMessage },
      );
    });
    await this.access.requireTenantMember(actor.tenantId, actor.userId);
    await this.requireProject(actor, projectId, true);
    const current = this.source(actor, projectId, source.id);
    if (scopeDigest(current) !== revision)
      throw new NotFoundException('诊断数据源授权已更新');
    return {
      projectId,
      runId,
      taskId,
      ...input,
      queriedAt: finishedAt.toISOString(),
      tools,
      report,
    };
  }

  async investigateIncident(
    actor: CollaborationActor,
    projectId: string,
    input: {
      sourceId: string;
      service: string;
      environment: string;
      from: string;
      to: string;
    },
    schedule: { runId: string; taskId: string; lease: string },
  ) {
    await this.access.requireTenantMember(actor.tenantId, actor.userId);
    await this.requireProject(actor, projectId, true);
    const source = this.source(actor, projectId, input.sourceId);
    if (
      source.service !== input.service ||
      source.environment !== input.environment
    )
      throw new NotFoundException('告警来源与诊断范围不匹配');
    return this.execute(actor, projectId, source, input, schedule);
  }

  async recoverySource(
    actor: CollaborationActor,
    projectId: string,
    sourceId: string,
  ) {
    await this.requireProject(actor, projectId);
    return this.source(actor, projectId, sourceId);
  }

  private sources(actor: CollaborationActor, projectId: string) {
    try {
      const parsed = z
        .array(operationsSourceInput)
        .max(100)
        .safeParse(
          JSON.parse(
            this.config.get<string>('OPERATIONS_PROJECT_SOURCES') || '[]',
          ) as unknown,
        );
      if (!parsed.success) return [];
      const scoped = parsed.data.filter(
        (source) =>
          source.tenantId === actor.tenantId &&
          source.projectIds.includes(projectId),
      );
      return scoped.filter(
        (source) => scoped.filter(({ id }) => id === source.id).length === 1,
      );
    } catch {
      return [];
    }
  }

  private source(
    actor: CollaborationActor,
    projectId: string,
    sourceId: string,
  ) {
    const source = this.sources(actor, projectId).find(
      ({ id }) => id === sourceId,
    );
    if (!source) throw new NotFoundException('找不到已授权的运维数据源');
    return source;
  }

  private async requireProject(
    actor: CollaborationActor,
    projectId: string,
    writable = false,
  ) {
    const { project } = await this.projects.detailWithMember(actor, projectId);
    if (project.type !== 'operations')
      throw new NotFoundException('找不到运维项目');
    if (writable && project.status !== 'active')
      throw new ConflictException('项目已归档');
    return project;
  }
}
