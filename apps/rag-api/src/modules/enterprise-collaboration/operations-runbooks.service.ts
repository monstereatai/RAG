import { createHash } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, In, type EntityManager } from 'typeorm';
import { z } from 'zod';
import { AgentActionEntity } from '../../providers/db/entities/agent-action.entity';
import { AgentRunEntity } from '../../providers/db/entities/agent-run.entity';
import { AgentTaskEntity } from '../../providers/db/entities/agent-task.entity';
import {
  BusinessProjectLinks,
  BusinessProjectMembers,
  BusinessProjects,
} from '../../providers/db/entities/enterprise-collaboration.entity';
import { BusinessProjectsService } from './business-projects.service';
import {
  CollaborationAccessService,
  type CollaborationActor,
} from './collaboration-access.service';
import { resourceId } from './collaboration.dto';
import { OperationsAgentService } from './operations-agent.service';
import { OperationsRecoveryService } from './operations-recovery.service';
import { executeApprovedRunbook } from './operations-runbook-execution';
import {
  operationsRunbookInput,
  readRunbookState,
  runbookAvailable,
  RunbookGatewayError,
  type OperationsRunbook,
} from './operations-runbook-gateway';

const route = 'operations_runbook';
const planLifetimeMs = 15 * 60_000;
const interruptedAfterMs = 120_000;
const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

export const runbookProposalInput = z
  .object({
    requestId: z.string().uuid(),
    runbookId: resourceId,
    value: z.boolean(),
    diagnosticRunId: resourceId.optional(),
  })
  .strict();

export const runbookDecisionInput = z
  .object({
    decision: z.enum(['approve', 'reject']),
    planHash: z.string().regex(/^[a-f0-9]{64}$/),
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

type Proposal = z.infer<typeof runbookProposalInput>;
type Decision = z.infer<typeof runbookDecisionInput>;
type Execution = Awaited<ReturnType<typeof executeApprovedRunbook>>;
type DecisionReceipt = Omit<Decision, 'planHash'> & {
  decidedBy: string;
  decidedAt: string;
};
type PlanScope = {
  id: string;
  taskId: string;
  tenantId: string;
  projectId: string;
  requesterId: string;
  runbookId: string;
  label: string;
  service: string;
  environment: string;
  setting: string;
  before: boolean;
  after: boolean;
  risk: OperationsRunbook['risk'];
  impact: string;
  revision: string;
  registryRevision: string;
  requestHash: string;
  diagnosticRunId?: string;
  expiresAt: string;
  createdAt: string;
};
type RecordedPlan = PlanScope & { planHash: string };
type RecordedProgress = {
  decision?: DecisionReceipt;
  execution?: Execution & { finishedAt?: string };
};

const mayApprove = (role: string) => role === 'owner' || role === 'admin';

@Injectable()
export class OperationsRunbooksService {
  constructor(
    private readonly db: DataSource,
    private readonly config: ConfigService,
    private readonly access: CollaborationAccessService,
    private readonly projects: BusinessProjectsService,
    private readonly operations: OperationsAgentService,
    private readonly recovery: OperationsRecoveryService,
  ) {}

  private readonly credentials = (name: string) =>
    this.config.get<string>(name);

  async catalog(actor: CollaborationActor, projectId: string) {
    const { project, member } = await this.project(
      this.db.manager,
      actor,
      projectId,
    );
    return {
      canApprove: project.status === 'active' && mayApprove(member.role),
      items: this.registry(actor, projectId).map((runbook) => ({
        id: runbook.id,
        label: runbook.label,
        service: runbook.service,
        environment: runbook.environment,
        setting: runbook.setting,
        allowedValues: runbook.allowedValues,
        available: runbookAvailable(runbook, this.credentials),
        risk: runbook.risk,
        impact: runbook.impact,
      })),
    };
  }

  async list(actor: CollaborationActor, projectId: string) {
    const { project, member } = await this.project(
      this.db.manager,
      actor,
      projectId,
    );
    const canApprove = project.status === 'active' && mayApprove(member.role);
    const runs = await this.db.manager.find(AgentRunEntity, {
      where: {
        tenantId: actor.tenantId,
        threadId: projectId,
        route,
        ...(!mayApprove(member.role) ? { userId: actor.userId } : {}),
      },
      order: { createdAt: 'DESC', id: 'DESC' },
      take: 100,
    });
    if (!runs.length) return { canApprove, items: [] };
    const actions = await this.db.manager.findBy(AgentActionEntity, {
      id: In(runs.map(({ id }) => digest([route, id, 'plan']))),
      tenantId: actor.tenantId,
      name: route,
    });
    const byRun = new Map(actions.map((action) => [action.runId, action]));
    const items = runs.flatMap((run) => {
      const action = byRun.get(run.id);
      return action ? [this.view(run, action)] : [];
    });
    return { canApprove, items };
  }

  async propose(actor: CollaborationActor, projectId: string, input: Proposal) {
    const parsed = runbookProposalInput.parse(input);
    await this.project(this.db.manager, actor, projectId, 'write');
    const requestHash = digest([
      parsed.runbookId,
      parsed.value,
      parsed.diagnosticRunId,
    ]);
    const id = digest([
      route,
      actor.tenantId,
      projectId,
      actor.userId,
      parsed.requestId,
    ]);
    const previous = await this.run(this.db.manager, actor, projectId, id);
    if (previous)
      return this.replayProposal(this.db.manager, previous, actor, requestHash);

    const runbook = this.runbook(actor, projectId, parsed.runbookId);
    if (!runbook.allowedValues.includes(parsed.value))
      throw new ForbiddenException('修复参数超出手册允许范围');
    if (parsed.diagnosticRunId) {
      const diagnostic = await this.operations.receipt(
        actor,
        projectId,
        parsed.diagnosticRunId,
      );
      if (
        diagnostic.service !== runbook.service ||
        diagnostic.environment !== runbook.environment
      )
        throw new ConflictException('诊断回执与修复目标不一致');
    }

    let before;
    try {
      before = await readRunbookState(runbook, this.credentials);
    } catch (error) {
      throw new ServiceUnavailableException(
        error instanceof RunbookGatewayError
          ? error.code
          : 'runbook_unavailable',
      );
    }
    if (before.status === 'pending')
      throw new ConflictException('目标仍有操作尚未确认');
    if (before.value === parsed.value)
      throw new ConflictException('目标已是请求值');

    return this.db.transaction(async (manager) => {
      await this.project(manager, actor, projectId, 'write', true);
      const existing = await this.run(manager, actor, projectId, id);
      if (existing)
        return this.replayProposal(manager, existing, actor, requestHash);
      const registryRevision = digest(runbook);
      if (
        digest(this.runbook(actor, projectId, runbook.id)) !== registryRevision
      )
        throw new ConflictException('修复手册已更新，请重新创建计划');
      const taskId = digest([route, id, 'task']);
      const now = Date.now();
      const scope: PlanScope = {
        id,
        taskId,
        tenantId: actor.tenantId,
        projectId,
        requesterId: actor.userId,
        runbookId: runbook.id,
        label: runbook.label,
        service: runbook.service,
        environment: runbook.environment,
        setting: runbook.setting,
        before: before.value,
        after: parsed.value,
        risk: runbook.risk,
        impact: runbook.impact,
        revision: before.revision,
        registryRevision,
        requestHash,
        diagnosticRunId: parsed.diagnosticRunId,
        expiresAt: new Date(now + planLifetimeMs).toISOString(),
        createdAt: new Date(now).toISOString(),
      };
      const record: RecordedPlan = { ...scope, planHash: digest(scope) };
      const relation = { tenantId: actor.tenantId, threadId: projectId };
      const run = await manager.save(AgentRunEntity, {
        ...relation,
        id,
        route,
        userId: actor.userId,
        mode: 'agentic',
        status: 'waiting_approval',
        requiresApproval: true,
        maxSteps: 2,
        maxToolCalls: 2,
        maxDelegations: 0,
        actionCount: 1,
      });
      await manager.insert(AgentTaskEntity, {
        ...relation,
        id: taskId,
        runId: id,
        role: route,
        ownerUserId: actor.userId,
        title: runbook.label,
        status: 'waiting_approval',
        approvalRequired: true,
      });
      const action = await manager.save(AgentActionEntity, {
        id: digest([route, id, 'plan']),
        runId: id,
        tenantId: actor.tenantId,
        name: route,
        actionType: 'planning',
        status: 'waiting_approval',
        riskLevel: runbook.risk,
        requiresApproval: true,
        input: JSON.stringify(record),
      });
      await manager.insert(BusinessProjectLinks, [
        {
          id: digest([route, id, 'run-link']),
          tenantId: actor.tenantId,
          projectId,
          resourceType: 'run',
          resourceId: id,
        },
        {
          id: digest([route, id, 'task-link']),
          tenantId: actor.tenantId,
          projectId,
          resourceType: 'task',
          resourceId: taskId,
        },
      ]);
      return this.view(run, action);
    });
  }

  async detail(actor: CollaborationActor, projectId: string, planId: string) {
    const manager = this.db.manager;
    const { member } = await this.project(manager, actor, projectId);
    const run = await this.run(manager, actor, projectId, planId);
    if (!run || (!mayApprove(member.role) && run.userId !== actor.userId))
      throw new NotFoundException('找不到修复计划');
    return this.view(run, await this.action(manager, actor.tenantId, planId));
  }

  async recoveryReport(
    actor: CollaborationActor,
    projectId: string,
    planId: string,
    check = false,
    reportId?: string,
  ) {
    const manager = this.db.manager;
    const { member } = await this.project(
      manager,
      actor,
      projectId,
      check ? 'approve' : undefined,
    );
    const run = await this.run(manager, actor, projectId, planId);
    if (!run || (!mayApprove(member.role) && run.userId !== actor.userId))
      throw new NotFoundException('找不到修复计划');
    const action = await this.action(manager, actor.tenantId, planId);
    const record = this.record(action, run);
    const runbook = this.registry(actor, projectId).find(
      ({ id }) => id === record.runbookId,
    );
    const target =
      runbook && digest(runbook) === record.registryRevision
        ? runbook.recovery
        : undefined;
    return this.recovery.view(
      actor,
      { ...record, execution: this.progress(action).execution },
      target,
      check,
      reportId,
      check
        ? () => this.project(manager, actor, projectId, 'approve')
        : undefined,
    );
  }

  async decide(
    actor: CollaborationActor,
    projectId: string,
    planId: string,
    input: Decision,
  ) {
    const parsed = runbookDecisionInput.parse(input);
    await this.project(this.db.manager, actor, projectId, 'approve');
    const claimed = await this.db.transaction(async (manager) => {
      await this.project(manager, actor, projectId, 'approve', true);
      const run = await this.run(manager, actor, projectId, planId, true);
      if (!run) throw new NotFoundException('找不到修复计划');
      const action = await this.action(manager, actor.tenantId, planId);
      const record = this.record(action, run);
      if (record.planHash !== parsed.planHash)
        throw new ConflictException('修复审批计划已变化');
      const previous = this.progress(action);
      if (previous.decision) {
        if (
          previous.decision.decision !== parsed.decision ||
          previous.decision.reason !== parsed.reason
        )
          throw new ConflictException('修复计划已有审批决定');
        return { view: this.view(run, action) };
      }
      if (run.status !== 'waiting_approval')
        throw new ConflictException('修复计划不可审批');
      if (Date.parse(record.expiresAt) <= Date.now())
        throw new ConflictException('修复计划已过期');
      const runbook =
        parsed.decision === 'approve'
          ? this.requireCurrent(actor, record)
          : undefined;
      const decision: DecisionReceipt = {
        decision: parsed.decision,
        reason: parsed.reason,
        decidedBy: actor.userId,
        decidedAt: new Date().toISOString(),
      };
      action.status = runbook ? 'success' : 'skipped';
      action.approvedBy = runbook ? actor.userId : null;
      action.requiresApproval = false;
      action.output = JSON.stringify({ decision });
      await manager.save(action);
      run.status = runbook ? 'running' : 'cancelled';
      run.requiresApproval = false;
      if (!runbook) {
        run.finishedAt = new Date();
        run.cancelledAt = run.finishedAt;
        run.resultSummary = '修复计划已驳回';
      }
      await manager.save(run);
      await manager.update(
        AgentTaskEntity,
        { id: record.taskId, tenantId: actor.tenantId },
        {
          status: run.status,
          approvalRequired: false,
          resultSummary: run.resultSummary,
        },
      );
      return runbook ? { record, runbook } : { view: this.view(run, action) };
    });
    if ('view' in claimed) return claimed.view;

    const { record, runbook } = claimed;
    const started = Date.now();
    const authorize = async () => {
      await this.project(this.db.manager, actor, projectId, 'approve');
      if (record.requesterId !== actor.userId) {
        await this.project(
          this.db.manager,
          { ...actor, userId: record.requesterId },
          projectId,
          'write',
        );
      }
      this.requireCurrent(actor, record);
      const current = await this.run(this.db.manager, actor, projectId, planId);
      if (current?.status !== 'running')
        throw new ConflictException('修复执行已中断');
    };

    let execution: Execution;
    try {
      await authorize();
    } catch {
      execution = { status: 'failed', code: 'authorization_changed' };
      return this.finish(actor, projectId, record, execution, started);
    }
    try {
      execution = await executeApprovedRunbook(
        runbook,
        record,
        this.credentials,
        authorize,
        runbook.recovery
          ? () => this.recovery.capture(actor, record, runbook.recovery!)
          : undefined,
      );
    } catch {
      execution = { status: 'unknown', code: 'execution_unconfirmed' };
    }
    return this.finish(actor, projectId, record, execution, started);
  }

  private async finish(
    actor: CollaborationActor,
    projectId: string,
    record: RecordedPlan,
    execution: Execution,
    started: number,
  ) {
    return this.db.transaction(async (manager) => {
      const run = await this.run(manager, actor, projectId, record.id, true);
      if (!run) throw new NotFoundException('找不到修复计划');
      const action = await this.action(manager, actor.tenantId, record.id);
      const progress = this.progress(action);
      if (!progress.decision || progress.decision.decidedBy !== actor.userId)
        throw new ConflictException('修复审批状态已变化');
      if (progress.execution) return this.view(run, action);
      const finishedAt = new Date();
      const receipt = { ...execution, finishedAt: finishedAt.toISOString() };
      action.output = JSON.stringify({ ...progress, execution: receipt });
      await manager.save(action);
      await manager.insert(AgentActionEntity, {
        id: digest([route, record.id, 'execution']),
        tenantId: actor.tenantId,
        runId: run.id,
        name: 'operations_runbook_execution',
        actionType: 'tool',
        status: execution.status === 'applied' ? 'success' : 'failed',
        riskLevel: record.risk,
        approvedBy: actor.userId,
        durationMs: Math.max(0, Date.now() - started),
        output: JSON.stringify(receipt),
      });
      run.status = execution.status === 'applied' ? 'completed' : 'failed';
      run.finishedAt = finishedAt;
      run.actionCount = 2;
      run.errorMessage = execution.code ?? null;
      run.resultSummary = execution.status;
      await manager.save(run);
      await manager.update(
        AgentTaskEntity,
        { id: record.taskId, tenantId: actor.tenantId },
        {
          status: run.status,
          errorMessage: run.errorMessage,
          resultSummary: run.resultSummary,
        },
      );
      return this.view(run, action);
    });
  }

  private async project(
    manager: EntityManager,
    actor: CollaborationActor,
    projectId: string,
    mode?: 'write' | 'approve',
    lock = false,
  ) {
    if (!lock) {
      await this.access.requireTenantMember(actor.tenantId, actor.userId);
      const { project, member } = await this.projects.detailWithMember(
        actor,
        projectId,
      );
      if (project.type !== 'operations')
        throw new NotFoundException('找不到运维项目');
      this.requireMode(project.status, member.role, mode);
      return { project, member };
    }
    const relation = {
      id: projectId,
      tenantId: actor.tenantId,
      type: 'operations',
    } as const;
    const project = await manager.findOne(BusinessProjects, {
      where: relation,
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
    if (!project || !member) throw new NotFoundException('找不到运维项目');
    this.requireMode(project.status, member.role, mode);
    return { project, member };
  }

  private requireMode(
    status: string,
    role: string,
    mode?: 'write' | 'approve',
  ) {
    if (mode && status !== 'active') throw new ConflictException('项目已归档');
    if (mode === 'approve' && !mayApprove(role))
      throw new ForbiddenException('项目角色无权审批修复计划');
  }

  private registry(actor: CollaborationActor, projectId: string) {
    try {
      const raw = this.config.get<string>('OPERATIONS_PROJECT_RUNBOOKS');
      const configured = z
        .array(operationsRunbookInput)
        .max(200)
        .parse(JSON.parse(raw ?? '[]') as unknown);
      const entries = configured.filter(
        (entry) =>
          entry.tenantId === actor.tenantId &&
          entry.projectIds.includes(projectId),
      );
      const unique = new Set(entries.map(({ id }) => id));
      return unique.size === entries.length ? entries : [];
    } catch {
      return [];
    }
  }

  private runbook(actor: CollaborationActor, projectId: string, id: string) {
    const runbook = this.registry(actor, projectId).find(
      (entry) => entry.id === id,
    );
    if (!runbook) throw new NotFoundException('找不到已授权的修复手册');
    return runbook;
  }

  private requireCurrent(actor: CollaborationActor, plan: RecordedPlan) {
    const runbook = this.runbook(actor, plan.projectId, plan.runbookId);
    if (
      digest(runbook) !== plan.registryRevision ||
      !runbook.allowedValues.includes(plan.after)
    )
      throw new ConflictException('修复手册已更新，请重新创建计划');
    return runbook;
  }

  private run(
    manager: EntityManager,
    actor: CollaborationActor,
    projectId: string,
    id: string,
    lock = false,
  ) {
    const where = { id, tenantId: actor.tenantId, threadId: projectId, route };
    return lock
      ? manager.findOne(AgentRunEntity, {
          where,
          lock: { mode: 'pessimistic_write' },
        })
      : manager.findOneBy(AgentRunEntity, where);
  }

  private async action(
    manager: EntityManager,
    tenantId: string,
    runId: string,
  ) {
    const action = await manager.findOneBy(AgentActionEntity, {
      id: digest([route, runId, 'plan']),
      tenantId,
      runId,
      name: route,
    });
    if (!action?.input) throw new NotFoundException('找不到修复计划');
    return action;
  }

  private record(action: AgentActionEntity, run: AgentRunEntity): RecordedPlan {
    const record = JSON.parse(action.input ?? '{}') as RecordedPlan;
    const { planHash, ...scope } = record;
    if (
      digest(scope) !== planHash ||
      record.id !== run.id ||
      record.tenantId !== run.tenantId ||
      record.projectId !== run.threadId ||
      record.requesterId !== run.userId
    )
      throw new ConflictException('修复计划完整性校验失败');
    return record;
  }

  private progress(action: AgentActionEntity) {
    return JSON.parse(action.output ?? '{}') as RecordedProgress;
  }

  private async replayProposal(
    manager: EntityManager,
    run: AgentRunEntity,
    actor: CollaborationActor,
    requestHash: string,
  ) {
    const action = await this.action(manager, actor.tenantId, run.id);
    const record = this.record(action, run);
    if (
      record.requestHash !== requestHash ||
      record.requesterId !== actor.userId
    )
      throw new ConflictException('此请求编号已用于其他修复计划');
    return this.view(run, action);
  }

  private view(run: AgentRunEntity, action: AgentActionEntity) {
    const record = this.record(action, run);
    const { decision, execution: recordedExecution } = this.progress(action);
    let execution: RecordedProgress['execution'] = recordedExecution;
    if (
      !execution &&
      run.status === 'waiting_approval' &&
      Date.parse(record.expiresAt) <= Date.now()
    )
      execution = { status: 'failed', code: 'plan_expired' };
    if (
      !execution &&
      run.status === 'running' &&
      decision &&
      Date.parse(decision.decidedAt) + interruptedAfterMs <= Date.now()
    )
      execution = { status: 'unknown', code: 'execution_interrupted' };
    const status =
      execution?.status ??
      (decision?.decision === 'reject'
        ? ('rejected' as const)
        : decision
          ? ('running' as const)
          : ('waiting_approval' as const));
    return {
      id: record.id,
      taskId: record.taskId,
      planHash: record.planHash,
      runbookId: record.runbookId,
      label: record.label,
      service: record.service,
      environment: record.environment,
      setting: record.setting,
      requesterId: record.requesterId,
      before: record.before,
      after: record.after,
      risk: record.risk,
      impact: record.impact,
      status,
      expiresAt: record.expiresAt,
      createdAt: record.createdAt,
      decision: decision && {
        decision: decision.decision,
        userId: decision.decidedBy,
        decidedAt: decision.decidedAt,
        reason: decision.reason,
      },
      execution: execution && {
        ...execution,
        finishedAt: execution.finishedAt ?? run.finishedAt?.toISOString(),
      },
    };
  }
}
