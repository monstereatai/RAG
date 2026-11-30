import { createHash } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { AgentActionEntity } from '../../providers/db/entities/agent-action.entity';
import { AgentRunEntity } from '../../providers/db/entities/agent-run.entity';
import type { CollaborationActor } from './collaboration-access.service';
import { OperationsAgentService } from './operations-agent.service';
import {
  assessOperationsRecovery,
  type RecoveryObservation,
} from './operations-recovery-assessment';
import { collect, type OperationsSource } from './operations-observability';
import { probeRecoveryReadiness } from './operations-recovery-readiness';
import type { OperationsRunbook } from './operations-runbook-gateway';

const baselineName = 'operations_recovery_baseline';
const reportName = 'operations_recovery_report';
const idFor = (...parts: unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');
type Target = NonNullable<OperationsRunbook['recovery']>;
type Plan = {
  id: string;
  projectId: string;
  service: string;
  environment: string;
  requesterId: string;
  diagnosticRunId?: string;
  execution?: { status: string; finishedAt?: string };
};
type Baseline = { revision: string; observation: RecoveryObservation };
type Report = {
  id: string;
  planId: string;
  service: string;
  environment: string;
  executionStatus: string;
  createdAt: string;
  before: RecoveryObservation;
  after: RecoveryObservation;
  assessment: ReturnType<typeof assessOperationsRecovery>;
};

@Injectable()
export class OperationsRecoveryService {
  constructor(
    private readonly db: DataSource,
    private readonly config: ConfigService,
    private readonly operations: OperationsAgentService,
  ) {}

  private readonly credentials = (name: string) =>
    this.config.get<string>(name);

  async capture(actor: CollaborationActor, plan: Plan, target: Target) {
    const source = await this.resolveSource(actor, plan, target);
    const observation = await this.observe(source, target, Date.now());
    const current = await this.resolveSource(actor, plan, target);
    const revision = idFor(target, source);
    if (revision !== idFor(target, current))
      throw new ConflictException('恢复观测配置已更新');
    await this.db.manager.insert(AgentActionEntity, {
      id: idFor(plan.id, baselineName),
      tenantId: actor.tenantId,
      runId: plan.id,
      name: baselineName,
      actionType: 'tool',
      status: 'success',
      output: JSON.stringify({ revision, observation } satisfies Baseline),
    });
  }

  async view(
    actor: CollaborationActor,
    plan: Plan,
    target?: Target,
    check = false,
    reportId?: string,
    reauthorize?: () => Promise<unknown>,
  ) {
    const notFound = () => new NotFoundException('找不到该修复计划的验证报告');
    if (!target) {
      if (reportId) throw notFound();
      return { status: 'unconfigured' as const };
    }
    const scope = { tenantId: actor.tenantId, runId: plan.id };
    const row = await this.db.manager.findOneBy(AgentActionEntity, {
      ...scope,
      name: baselineName,
    });
    if (!row?.output) {
      if (reportId) throw notFound();
      return { status: 'unconfigured' as const };
    }
    const before = JSON.parse(row.output) as Baseline;
    const source = await this.resolveSource(actor, plan, target);
    const revision = idFor(target, source);
    if (revision !== before.revision)
      throw new ConflictException('恢复观测范围已变更');
    const existing = await this.db.manager.findOne(AgentActionEntity, {
      where: {
        ...scope,
        name: reportName,
        ...(reportId ? { id: reportId } : {}),
      },
      order: { createdAt: 'DESC', id: 'DESC' },
    });
    if (reportId && !existing?.output) throw notFound();
    const prior = existing?.output
      ? (JSON.parse(existing.output) as Report)
      : undefined;
    if (
      prior &&
      (!check || Date.now() - Date.parse(prior.createdAt) < 60_000)
    ) {
      return this.result(actor, plan, prior);
    }

    if (!plan.execution?.finishedAt) return { status: 'pending' as const };
    const now = Date.now();
    const notBefore =
      Date.parse(plan.execution.finishedAt) +
      (target.settleSeconds + target.windowSeconds) * 1_000;
    if (now < notBefore)
      return {
        status: 'pending' as const,
        notBefore: new Date(notBefore).toISOString(),
      };
    if (!check) return { status: 'ready' as const };
    const after = await this.observe(source, target, now);
    const current = await this.resolveSource(actor, plan, target);
    if (revision !== idFor(target, current))
      throw new ConflictException('恢复观测范围已变更');
    await reauthorize?.();
    const report: Report = {
      id: idFor(plan.id, reportName, after.window.to),
      planId: plan.id,
      service: plan.service,
      environment: plan.environment,
      executionStatus: plan.execution.status,
      createdAt: new Date(now).toISOString(),
      before: before.observation,
      after,
      assessment: assessOperationsRecovery(before.observation, after, {
        metric: { operator: target.operator, threshold: target.threshold },
        minDistinctSamples: target.minDistinctSamples,
        maxSampleAgeMs: target.maxSampleAgeSeconds * 1_000,
      }),
    };
    const recorded = await this.db.transaction(async (manager) => {
      const run = await manager.findOne(AgentRunEntity, {
        where: {
          id: plan.id,
          tenantId: actor.tenantId,
          threadId: plan.projectId,
        },
        lock: { mode: 'pessimistic_write' },
      });
      if (!run) throw notFound();
      const latest = await manager.findOne(AgentActionEntity, {
        where: { ...scope, name: reportName },
        order: { createdAt: 'DESC', id: 'DESC' },
      });
      if (latest?.output) {
        const stored = JSON.parse(latest.output) as Report;
        if (now - Date.parse(stored.createdAt) < 60_000) return stored;
      }
      await manager.insert(AgentActionEntity, {
        ...scope,
        id: report.id,
        name: reportName,
        actionType: 'tool',
        status: 'success',
        output: JSON.stringify(report),
      });
      return report;
    });
    return this.result(actor, plan, recorded);
  }

  private async result(actor: CollaborationActor, plan: Plan, report: Report) {
    const diagnostic =
      plan.diagnosticRunId && actor.userId === plan.requesterId
        ? await this.operations
            .receipt(actor, plan.projectId, plan.diagnosticRunId)
            .catch(() => undefined)
        : undefined;
    return {
      status: 'recorded' as const,
      report: { ...report, diagnosticRunId: diagnostic?.runId },
    };
  }

  private async resolveSource(
    actor: CollaborationActor,
    plan: Plan,
    target: Target,
  ) {
    const source = await this.operations.recoverySource(
      actor,
      plan.projectId,
      target.sourceId,
    );
    if (
      source.service !== plan.service ||
      source.environment !== plan.environment ||
      !source.prometheus?.metricNames.includes(target.metric)
    )
      throw new ConflictException('恢复观测源与审批目标不匹配');
    return source;
  }

  private async observe(
    source: OperationsSource,
    target: Target,
    to: number,
  ): Promise<RecoveryObservation> {
    const scope = {
      sourceId: source.id,
      service: source.service,
      environment: source.environment,
      metric: target.metric,
    };
    const window = {
      from: new Date(to - target.windowSeconds * 1_000).toISOString(),
      to: new Date(to).toISOString(),
    };
    const [readiness, { logs, metrics, alerts }] = await Promise.all([
      probeRecoveryReadiness(target.readiness, scope, this.credentials),
      collect(
        {
          ...source,
          ...(source.openObserve && {
            openObserve: { ...source.openObserve, changesStream: undefined },
          }),
        },
        window,
        { metric: target.metric },
        this.credentials,
      ),
    ]);
    return { scope, window, readiness, tools: { logs, metrics, alerts } };
  }
}
