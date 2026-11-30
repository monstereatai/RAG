import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager, Like } from 'typeorm';
import { z } from 'zod';
import { AgentActionEntity } from '../../providers/db/entities/agent-action.entity';
import { AgentRunEntity } from '../../providers/db/entities/agent-run.entity';
import { AgentTaskEntity } from '../../providers/db/entities/agent-task.entity';
import {
  BusinessProjects,
  BusinessProjectLinks,
  BusinessProjectMembers,
} from '../../providers/db/entities/enterprise-collaboration.entity';
import type { DomainEventOutboxEntity } from '../../providers/db/entities/domain-event-outbox.entity';
import {
  DomainEventsService,
  OPERATIONS_INCIDENT_INVESTIGATION_EVENT,
} from '../domain-events/domain-events.service';
import { BusinessProjectsService } from './business-projects.service';
import {
  CollaborationAccessService,
  type CollaborationActor,
} from './collaboration-access.service';
import { CollaborationGroupsService } from './collaboration-groups.service';
import {
  OperationsAgentService,
  operationsDiagnosticRoute,
} from './operations-agent.service';
import {
  normalizeOperationsAlertBatch,
  operationsAlertReceiverId,
  operationsAlertReceiverInput,
  verifyOperationsAlertBearer,
  type OperationsAlertReceiver,
  type OperationsAlertReceiverRegistration,
} from './operations-alert-input';
import {
  advanceOperationsIncident,
  markOperationsInvestigationQueued,
  type OperationsIncidentState,
} from './operations-incident-state';

const scopeRoute = 'operations_incident_state';
const dispatchName = 'operations_incident_dispatch';
const receiverRegistryRoute = 'operations_alert_receiver';
const maxReceivers = 100;
const queueNode = 'incident-queued';
const leaseMs = 30_000;
const hash = (...parts: unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const scopeIdFor = (receiver: OperationsAlertReceiver) =>
  hash(
    scopeRoute,
    receiver.tenantId,
    receiver.projectId,
    receiver.service,
    receiver.environment,
  );
type Incident = {
  receiverId: string;
  projectId: string;
  service: string;
  environment: string;
  state: OperationsIncidentState;
  latestRunId?: string;
  recapCandidate?: boolean;
  takeover?: { generation: number; userId: string; at: string };
};
type Dispatch = {
  receiverId: string;
  revision: string;
  incidentId: string;
  taskId: string;
  generation: number;
  queuedAt: string;
};

@Injectable()
export class OperationsIncidentsService implements OnModuleInit {
  constructor(
    private readonly db: DataSource,
    private readonly config: ConfigService,
    private readonly access: CollaborationAccessService,
    private readonly projects: BusinessProjectsService,
    private readonly groups: CollaborationGroupsService,
    private readonly operations: OperationsAgentService,
    private readonly events: DomainEventsService,
  ) {}

  onModuleInit() {
    this.events.registerInternalHandler(
      OPERATIONS_INCIDENT_INVESTIGATION_EVENT,
      (event) => this.dispatch(event),
    );
  }

  private receivers() {
    try {
      const entries = z
        .array(operationsAlertReceiverInput)
        .max(100)
        .parse(
          JSON.parse(
            this.config.get<string>('OPERATIONS_ALERT_RECEIVERS') ?? '[]',
          ) as unknown,
        );
      return entries.filter(
        (entry) =>
          entries.filter(({ id }) => id === entry.id).length === 1 &&
          entries.filter((other) => scopeIdFor(entry) === scopeIdFor(other))
            .length === 1,
      );
    } catch {
      return [];
    }
  }

  // Registered receivers (project-managed) win over the deployment-level env
  // fallback so receive/dispatch always honour the latest stored policy.
  private async resolveReceiver(receiverId: string) {
    const row = await this.db.manager.findOneBy(AgentActionEntity, {
      id: receiverId,
      name: receiverRegistryRoute,
    });
    const stored = row?.input
      ? operationsAlertReceiverInput.safeParse(JSON.parse(row.input) as unknown)
      : undefined;
    if (stored?.success) return stored.data;
    return this.receivers().find(({ id }) => id === receiverId);
  }

  async listReceivers(actor: CollaborationActor, projectId: string) {
    const { project } = await this.projects.detailWithMember(actor, projectId);
    if (project.type !== 'operations')
      throw new NotFoundException('找不到运维项目');
    const rows = await this.db.manager.find(AgentActionEntity, {
      where: {
        tenantId: actor.tenantId,
        runId: projectId,
        name: receiverRegistryRoute,
      },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    const items = rows.flatMap((row) => {
      const parsed = row.input
        ? operationsAlertReceiverInput.safeParse(JSON.parse(row.input))
        : undefined;
      if (!parsed?.success) return [];
      const receiver = parsed.data;
      return [
        {
          id: receiver.id,
          service: receiver.service,
          environment: receiver.environment,
          sourceId: receiver.sourceId,
          groupId: receiver.groupId,
          credentialEnv: receiver.credentialEnv,
          enabled: receiver.enabled,
          cooldownSeconds: receiver.cooldownSeconds,
          maxInvestigations: receiver.maxInvestigations,
          webhookPath: `operations/alertmanager/${receiver.id}`,
          scopeId: scopeIdFor(receiver),
        },
      ];
    });
    return { items };
  }

  async upsertReceiver(
    actor: CollaborationActor,
    projectId: string,
    input: OperationsAlertReceiverRegistration,
  ) {
    return this.db.transaction(async (manager) => {
      const member = await this.lockProject(manager, actor, projectId);
      if (!['owner', 'admin'].includes(member.role))
        throw new ForbiddenException('需要项目管理权限');
      if (input.groupId) {
        const { group } = await this.groups.authorize(
          manager,
          actor,
          input.groupId,
        );
        if (
          group.status !== 'active' ||
          !(await manager.existsBy(BusinessProjectLinks, {
            tenantId: actor.tenantId,
            projectId,
            resourceType: 'group',
            resourceId: input.groupId,
          }))
        )
          throw new BadRequestException('通知对象必须是已关联的活动工作群');
      }
      const source = await this.operations
        .recoverySource(actor, projectId, input.sourceId)
        .catch(() => undefined);
      if (!source) throw new NotFoundException('找不到已授权的运维数据源');
      if (
        source.service !== input.service ||
        source.environment !== input.environment
      )
        throw new BadRequestException('接收范围与数据源服务/环境不匹配');
      const id = operationsAlertReceiverId(
        actor.tenantId,
        projectId,
        input.service,
        input.environment,
      );
      const scopedCredential = 'OPERATIONS_ALERT_TOKEN_' + id.toUpperCase();
      if (
        input.credentialEnv !== scopedCredential ||
        !this.config.get<string>(scopedCredential)
      )
        throw new BadRequestException('接收凭证尚未为此告警范围登记');
      const receiver: OperationsAlertReceiver = {
        ...input,
        id,
        tenantId: actor.tenantId,
        projectId,
        actorId: actor.userId,
      };
      const existing = await manager.findOneBy(AgentActionEntity, {
        id,
        tenantId: actor.tenantId,
        name: receiverRegistryRoute,
      });
      if (
        !existing &&
        (await manager.count(AgentActionEntity, {
          where: {
            tenantId: actor.tenantId,
            runId: projectId,
            name: receiverRegistryRoute,
          },
        })) >= maxReceivers
      )
        throw new BadRequestException('告警接收器数量已达上限');
      if (existing) {
        existing.input = JSON.stringify(receiver);
        await manager.save(existing);
      } else {
        await manager.insert(AgentActionEntity, {
          id,
          tenantId: actor.tenantId,
          runId: projectId,
          name: receiverRegistryRoute,
          actionType: 'config',
          status: 'success',
          input: JSON.stringify(receiver),
        });
      }
      return {
        id,
        service: receiver.service,
        environment: receiver.environment,
        sourceId: receiver.sourceId,
        groupId: receiver.groupId,
        credentialEnv: receiver.credentialEnv,
        enabled: receiver.enabled,
        cooldownSeconds: receiver.cooldownSeconds,
        maxInvestigations: receiver.maxInvestigations,
        webhookPath: `operations/alertmanager/${id}`,
        scopeId: scopeIdFor(receiver),
      };
    });
  }

  async receive(
    receiverId: string,
    authorization: string | undefined,
    payload: unknown,
  ) {
    const receiver = await this.resolveReceiver(receiverId);
    if (
      !receiver ||
      !verifyOperationsAlertBearer(
        this.config.get<string>(receiver.credentialEnv),
        authorization,
      )
    )
      throw new UnauthorizedException('告警接收凭证无效');
    const now = new Date();
    let batch: ReturnType<typeof normalizeOperationsAlertBatch>;
    try {
      batch = normalizeOperationsAlertBatch(receiver, payload, now);
    } catch {
      throw new BadRequestException('告警格式或登记范围不匹配');
    }
    const actor = { tenantId: receiver.tenantId, userId: receiver.actorId };
    await this.access.requireTenantMember(actor.tenantId, actor.userId);
    const source = await this.operations.recoverySource(
      actor,
      receiver.projectId,
      receiver.sourceId,
    );
    if (
      source.service !== receiver.service ||
      source.environment !== receiver.environment
    )
      throw new NotFoundException('告警来源不可用');
    const incidentId = scopeIdFor(receiver);
    return this.db.transaction(async (manager) => {
      await this.lockProject(manager, actor, receiver.projectId);
      const prior = await this.load(manager, actor.tenantId, incidentId);
      const decision = advanceOperationsIncident(
        prior?.incident.state,
        receiver,
        batch,
        now,
      );
      const incident: Incident = {
        ...prior?.incident,
        receiverId,
        projectId: receiver.projectId,
        service: receiver.service,
        environment: receiver.environment,
        state: decision.state,
        recapCandidate:
          decision.recapCandidate ||
          (decision.state.generation === prior?.incident.state.generation &&
            prior.incident.recapCandidate),
      };
      let queued = false;
      if (
        decision.eligible &&
        incident.takeover?.generation !== decision.state.generation
      ) {
        const active = await manager.countBy(AgentRunEntity, {
          tenantId: actor.tenantId,
          threadId: receiver.projectId,
          route: operationsDiagnosticRoute,
          status: 'running',
          currentNode: Like('incident-%'),
        });
        if (active < receiver.maxInvestigations) {
          incident.state = markOperationsInvestigationQueued(
            decision.state,
            now,
          );
          incident.latestRunId = await this.enqueue(
            manager,
            receiver,
            incidentId,
            incident.state.generation,
            now,
          );
          queued = true;
        }
      }
      if (prior) {
        prior.row.output = JSON.stringify(incident);
        await manager.save(prior.row);
      } else {
        await manager.insert(AgentRunEntity, {
          id: incidentId,
          tenantId: actor.tenantId,
          threadId: receiver.projectId,
          userId: actor.userId,
          mode: 'agentic',
          route: scopeRoute,
          status: 'completed',
          maxSteps: 0,
          maxToolCalls: 0,
          maxDelegations: 0,
          finishedAt: now,
        });
        await manager.insert(AgentActionEntity, {
          id: incidentId,
          tenantId: actor.tenantId,
          runId: incidentId,
          name: scopeRoute,
          actionType: 'event',
          status: 'success',
          output: JSON.stringify(incident),
        });
      }
      return {
        incidentId,
        queued,
        status: incident.state.status,
        disabled: !receiver.enabled,
      };
    });
  }

  async list(actor: CollaborationActor, projectId: string) {
    const { project, member } = await this.projects.detailWithMember(
      actor,
      projectId,
    );
    if (project.type !== 'operations')
      throw new NotFoundException('找不到运维项目');
    const runs = await this.db.manager.find(AgentRunEntity, {
      where: {
        tenantId: actor.tenantId,
        threadId: projectId,
        route: scopeRoute,
      },
      order: { createdAt: 'DESC' },
      take: 100,
    });
    const items = await Promise.all(
      runs.map(async ({ id }) => {
        const record = await this.load(this.db.manager, actor.tenantId, id);
        if (!record) return undefined;
        const { incident } = record;
        const latest =
          incident.latestRunId &&
          (await this.db.manager.findOneBy(AgentRunEntity, {
            id: incident.latestRunId,
            tenantId: actor.tenantId,
            threadId: projectId,
          }));
        return {
          id,
          service: incident.service,
          environment: incident.environment,
          state: incident.state,
          recapCandidate: !!incident.recapCandidate,
          takeover: incident.takeover,
          investigationStatus: latest
            ? latest.currentNode === queueNode
              ? 'queued'
              : latest.status
            : undefined,
          diagnosisRunId:
            latest &&
            latest.userId === actor.userId &&
            ['completed', 'failed'].includes(latest.status)
              ? latest.id
              : undefined,
        };
      }),
    );
    return {
      canTakeOver:
        project.status === 'active' && ['owner', 'admin'].includes(member.role),
      items: items.filter((item) => item !== undefined),
    };
  }

  async takeOver(
    actor: CollaborationActor,
    projectId: string,
    incidentId: string,
  ) {
    return this.db.transaction(async (manager) => {
      const member = await this.lockProject(manager, actor, projectId);
      if (!['owner', 'admin'].includes(member.role))
        throw new ForbiddenException('需要项目管理权限');
      const record = await this.load(manager, actor.tenantId, incidentId);
      if (!record || record.incident.projectId !== projectId)
        throw new NotFoundException('找不到告警事件');
      const { incident, row } = record;
      if (
        incident.state.status === 'resolved' ||
        incident.state.generation === 0
      )
        throw new ConflictException('没有可接管的当前告警');
      if (incident.takeover?.generation === incident.state.generation)
        return incident.takeover;
      incident.takeover = {
        generation: incident.state.generation,
        userId: actor.userId,
        at: new Date().toISOString(),
      };
      row.output = JSON.stringify(incident);
      await manager.save(row);
      return incident.takeover;
    });
  }

  private async enqueue(
    manager: EntityManager,
    receiver: OperationsAlertReceiver,
    incidentId: string,
    generation: number,
    now: Date,
  ) {
    const runId = hash(incidentId, generation);
    const taskId = hash(runId, 'task');
    const scope = { tenantId: receiver.tenantId, threadId: receiver.projectId };
    await manager.insert(AgentRunEntity, {
      ...scope,
      id: runId,
      userId: receiver.actorId,
      route: operationsDiagnosticRoute,
      mode: 'agentic',
      status: 'running',
      currentNode: queueNode,
      maxSteps: 1,
      maxToolCalls: 5,
      maxDelegations: 0,
    });
    await manager.insert(AgentTaskEntity, {
      ...scope,
      id: taskId,
      runId,
      ownerUserId: receiver.actorId,
      role: operationsDiagnosticRoute,
      status: 'queued',
      title: '告警只读调查',
    });
    await manager.insert(BusinessProjectLinks, [
      {
        id: randomUUID(),
        tenantId: receiver.tenantId,
        projectId: receiver.projectId,
        resourceType: 'run',
        resourceId: runId,
      },
      {
        id: randomUUID(),
        tenantId: receiver.tenantId,
        projectId: receiver.projectId,
        resourceType: 'task',
        resourceId: taskId,
      },
    ]);
    await manager.insert(AgentActionEntity, {
      id: hash(runId, dispatchName),
      tenantId: receiver.tenantId,
      runId,
      name: dispatchName,
      actionType: 'event',
      status: 'success',
      input: JSON.stringify({
        receiverId: receiver.id,
        revision: hash(receiver),
        incidentId,
        taskId,
        generation,
        queuedAt: now.toISOString(),
      } satisfies Dispatch),
    });
    await this.events.emitInTransaction(manager, {
      tenantId: receiver.tenantId,
      eventType: OPERATIONS_INCIDENT_INVESTIGATION_EVENT,
      aggregateType: 'operations_incident',
      aggregateId: runId,
      idempotencyKey: 'ops-investigation:' + runId,
    });
    return runId;
  }

  private async load(
    manager: EntityManager,
    tenantId: string,
    incidentId: string,
  ) {
    const row = await manager.findOneBy(AgentActionEntity, {
      tenantId,
      id: incidentId,
      name: scopeRoute,
    });
    return row?.output
      ? { row, incident: JSON.parse(row.output) as Incident }
      : undefined;
  }

  private async lockProject(
    manager: EntityManager,
    actor: CollaborationActor,
    projectId: string,
  ) {
    const project = await manager.findOne(BusinessProjects, {
      where: {
        tenantId: actor.tenantId,
        id: projectId,
        type: 'operations',
        status: 'active',
      },
      lock: { mode: 'pessimistic_write' },
    });
    const member =
      project &&
      (await manager.findOneBy(BusinessProjectMembers, {
        tenantId: actor.tenantId,
        projectId,
        userId: actor.userId,
        status: 'active',
      }));
    if (!member) throw new NotFoundException('找不到活动运维项目');
    return member;
  }

  async dispatch(event: DomainEventOutboxEntity) {
    if (
      !event.tenantId ||
      event.eventType !== OPERATIONS_INCIDENT_INVESTIGATION_EVENT
    )
      return;
    const runId = event.aggregateId;
    const scope = {
      id: runId,
      tenantId: event.tenantId,
      route: operationsDiagnosticRoute,
    };
    const run = await this.db.manager.findOneBy(AgentRunEntity, scope);
    const marker =
      run &&
      (await this.db.manager.findOneBy(AgentActionEntity, {
        tenantId: event.tenantId,
        runId,
        name: dispatchName,
      }));
    if (!run?.userId || !marker?.input) return;
    const actor = { tenantId: event.tenantId, userId: run.userId };
    const intent = JSON.parse(marker.input) as Dispatch;
    const receiver = await this.resolveReceiver(intent.receiverId);
    const enabled = receiver?.enabled && hash(receiver) === intent.revision;
    const lease = 'incident-running:' + randomUUID();
    const claimed = await this.db.transaction(async (manager) => {
      // Use the same project-before-run lock order as intake and take-over.
      const permitted =
        enabled &&
        (await this.lockProject(manager, actor, run.threadId).catch(
          (error: unknown) => {
            if (error instanceof NotFoundException) return false;
            throw error;
          },
        ));
      const current = await manager.findOne(AgentRunEntity, {
        where: scope,
        lock: { mode: 'pessimistic_write' },
      });
      if (!current) return 'skip';
      if (current.status !== 'running')
        return current.status === 'completed' ||
          current.errorMessage === 'diagnostic_unavailable'
          ? 'notify'
          : 'skip';
      if (
        current.currentNode?.startsWith('incident-running:') &&
        current.lastCheckpointAt &&
        Date.now() - current.lastCheckpointAt.getTime() < leaseMs
      )
        throw new ConflictException('告警调查租约仍有效');
      const incident = await this.load(
        manager,
        actor.tenantId,
        intent.incidentId,
      );
      if (
        !permitted ||
        !incident ||
        incident.incident.state.status !== 'firing' ||
        incident.incident.state.generation !== intent.generation ||
        incident.incident.takeover?.generation === intent.generation
      ) {
        await manager.update(AgentRunEntity, scope, {
          status: 'cancelled',
          currentNode: null,
          finishedAt: new Date(),
          errorMessage: 'incident_no_longer_eligible',
        });
        await manager.update(
          AgentTaskEntity,
          { id: intent.taskId, tenantId: actor.tenantId },
          { status: 'cancelled', errorMessage: 'incident_no_longer_eligible' },
        );
        return 'skip';
      }
      await manager.update(AgentRunEntity, scope, {
        currentNode: lease,
        lastCheckpointAt: new Date(),
      });
      await manager.update(
        AgentTaskEntity,
        { id: intent.taskId, tenantId: actor.tenantId },
        { status: 'running' },
      );
      return 'run';
    });
    if (!enabled || !receiver || claimed === 'skip') return;
    if (claimed === 'run') {
      const time = Date.parse(intent.queuedAt);
      try {
        const allowed = await this.resolveReceiver(intent.receiverId);
        if (!allowed?.enabled || hash(allowed) !== intent.revision)
          throw new ForbiddenException('告警调查规则已停用或更新');
        await this.operations.investigateIncident(
          actor,
          receiver.projectId,
          {
            sourceId: receiver.sourceId,
            service: receiver.service,
            environment: receiver.environment,
            from: new Date(time - 15 * 60_000).toISOString(),
            to: new Date(time).toISOString(),
          },
          { runId, taskId: intent.taskId, lease },
        );
      } catch (error) {
        if (
          !(
            error instanceof NotFoundException ||
            error instanceof ForbiddenException
          )
        )
          throw error;
        await this.db.transaction(async (manager) => {
          const result = await manager.update(
            AgentRunEntity,
            { ...scope, status: 'running', currentNode: lease },
            {
              status: 'cancelled',
              currentNode: null,
              finishedAt: new Date(),
              errorMessage: 'incident_authorization_changed',
            },
          );
          if (result.affected)
            await manager.update(
              AgentTaskEntity,
              { id: intent.taskId, tenantId: actor.tenantId },
              {
                status: 'cancelled',
                errorMessage: 'incident_authorization_changed',
              },
            );
        });
        return;
      }
    }
    const currentReceiver = await this.resolveReceiver(intent.receiverId);
    if (
      receiver.groupId &&
      currentReceiver?.enabled &&
      hash(currentReceiver) === intent.revision
    ) {
      await this.groups.sendMessage(actor, receiver.groupId, {
        projectId: receiver.projectId,
        mentions: [],
        attachmentRefs: [],
        idempotencyKey: 'operations-incident:' + runId,
        content: `告警调查已记录 · ${receiver.service} · ${receiver.environment}\n请在项目运维面板查看告警状态并按需接管。\n/?collaborationProject=${encodeURIComponent(receiver.projectId)}&operationsIncident=${intent.incidentId}`,
      });
    }
  }
}
