import { createHash, randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import {
  DataSource,
  EntityManager,
  In,
  LessThan,
  LessThanOrEqual,
} from 'typeorm';
import { z } from 'zod';
import { ScheduledJobEntity } from '../../providers/db/entities/job.entity';
import { JobExecutionEntity } from '../../providers/db/entities/job-execution.entity';
import {
  BusinessProjectLinks,
  BusinessProjectMembers,
  BusinessProjects,
} from '../../providers/db/entities/enterprise-collaboration.entity';
import { AnalyticsAgentService } from './analytics-agent.service';
import { resourceId } from './collaboration.dto';
import {
  CollaborationAccessService,
  type CollaborationActor,
} from './collaboration-access.service';
import { BusinessProjectsService } from './business-projects.service';
import { CollaborationGroupsService } from './collaboration-groups.service';
import {
  evaluateSubscription,
  nextSubscriptionRun,
  subscriptionInput,
  subscriptionWindow,
  type AnalyticsSubscriptionInput,
} from './analytics-subscription.policy';

const kind = 'project_analytics';
const linkType = 'analytics_subscription';
const configSchema = subscriptionInput.extend({ projectId: resourceId });
type SubscriptionConfig = z.infer<typeof configSchema>;
const digest = (parts: (string | number)[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');
type QueryReceipt = Awaited<ReturnType<AnalyticsAgentService['query']>>;
type LastOutcome = {
  runId?: string;
  freshness?: 'fresh' | 'stale' | 'unknown';
  observedAt: string;
  sourceAsOf?: string;
  observedValue?: string;
  alert?: boolean;
  code?: string;
};

function outcome(text: string | null): LastOutcome | undefined {
  return text ? (JSON.parse(text) as LastOutcome) : undefined;
}

function readConfig(job: ScheduledJobEntity) {
  return configSchema.parse(JSON.parse(job.analysisConfig) as unknown);
}

function metricValue(receipt: QueryReceipt, to?: string): string | undefined {
  if (!('runId' in receipt) || receipt.result.status !== 'completed') return;
  const [table, ...other] = receipt.result.results;
  if (!table || other.length || table.status !== 'completed' || table.truncated)
    return;
  const value = table.columns.indexOf('metric_value');
  if (value < 0) return;
  const period = table.columns.indexOf('period');
  const rows =
    period >= 0 ? table.rows.filter((row) => row[period] === to) : table.rows;
  if (rows.length !== 1) return;
  const cell = rows[0][value];
  return typeof cell === 'number' || typeof cell === 'string'
    ? String(cell)
    : undefined;
}

@Injectable()
export class AnalyticsSubscriptionsService {
  private polling = false;

  constructor(
    private readonly db: DataSource,
    private readonly access: CollaborationAccessService,
    private readonly projects: BusinessProjectsService,
    private readonly groups: CollaborationGroupsService,
    private readonly analytics: AnalyticsAgentService,
  ) {}

  async list(actor: CollaborationActor, projectId: string) {
    await this.project(actor, projectId, false);
    const rows = await this.db.manager
      .createQueryBuilder(ScheduledJobEntity, 'job')
      .innerJoin(
        BusinessProjectLinks.options.name,
        'link',
        'link.tenantId = job.tenantId AND link.resourceId = job.id AND link.resourceType = :linkType AND link.projectId = :projectId',
        { linkType, projectId },
      )
      .where(
        'job.tenantId = :tenantId AND job.userId = :userId AND job.taskKind = :kind',
        { ...actor, kind },
      )
      .orderBy('job.createdAt', 'DESC')
      .addOrderBy('job.id', 'DESC')
      .take(100)
      .getMany();
    const profile = await this.analytics
      .profile(actor, projectId)
      .catch(() => undefined);
    const sources = new Set(profile?.sources.map(({ id }) => id));
    return {
      items: rows.map((job) => {
        const config = readConfig(job);
        return this.view(job, config, sources.has(config.sourceId));
      }),
    };
  }

  async create(
    actor: CollaborationActor,
    projectId: string,
    input: AnalyticsSubscriptionInput,
    now = new Date(),
  ) {
    const config = { ...input, projectId };
    await this.authorize(actor, config);
    const id = digest([
      kind,
      actor.tenantId,
      projectId,
      actor.userId,
      input.requestId,
    ]);
    const configJson = JSON.stringify(config);
    const job = await this.db.transaction(async (manager) => {
      await manager.findOneOrFail(BusinessProjects, {
        where: { tenantId: actor.tenantId, id: projectId },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        !(await manager.existsBy(BusinessProjectMembers, {
          tenantId: actor.tenantId,
          projectId,
          userId: actor.userId,
          status: 'active',
          role: In(['owner', 'admin']),
        }))
      )
        throw new ForbiddenException('项目角色无权管理分析订阅');
      const prior = await manager.findOneBy(ScheduledJobEntity, { id });
      if (prior) {
        if (prior.analysisConfig !== configJson)
          throw new ConflictException('此订阅请求编号已用于其他配置');
        return prior;
      }
      const created = await manager.save(ScheduledJobEntity, {
        id,
        tenantId: actor.tenantId,
        userId: actor.userId,
        type: 'cron',
        taskKind: kind,
        name: input.name,
        instruction: input.metricId,
        sourceType: 'natural_language',
        analysisConfig: configJson,
        enabled: true,
        running: false,
        cron: `${input.minute} ${input.hour} * * ${input.weekday ?? '*'}`,
        nextRunAt: nextSubscriptionRun(input, now),
      });
      await manager.insert(BusinessProjectLinks, {
        id: randomUUID(),
        tenantId: actor.tenantId,
        projectId,
        resourceType: linkType,
        resourceId: id,
      });
      return created;
    });
    return this.view(job, config);
  }

  async setEnabled(
    actor: CollaborationActor,
    projectId: string,
    id: string,
    enabled: boolean,
    now = new Date(),
  ) {
    await this.project(actor, projectId, false);
    const fields = {
      id,
      taskKind: kind,
      tenantId: actor.tenantId,
      userId: actor.userId,
    } as const;
    const prior = await this.db.manager.findOneBy(ScheduledJobEntity, fields);
    if (!prior || readConfig(prior).projectId !== projectId)
      throw new NotFoundException('找不到分析订阅');
    const config = readConfig(prior);
    if (enabled) await this.authorize(actor, config);
    const job = await this.db.transaction(async (manager) => {
      const job = await manager.findOne(ScheduledJobEntity, {
        where: fields,
        lock: { mode: 'pessimistic_write' },
      });
      if (!job) throw new NotFoundException('找不到分析订阅');
      if (job.enabled === enabled) return job;
      job.enabled = enabled;
      job.version++;
      job.nextRunAt = enabled ? nextSubscriptionRun(config, now) : null;
      return manager.save(job);
    });
    return this.view(job, config, enabled);
  }

  @Interval('projectAnalyticsSubscriptions', 15_000)
  async poll(now = new Date()) {
    if (this.polling) return;
    this.polling = true;
    try {
      await this.recoverInterrupted(now);
      const due = await this.db.manager.find(ScheduledJobEntity, {
        where: {
          taskKind: kind,
          enabled: true,
          running: false,
          nextRunAt: LessThanOrEqual(now),
        },
        order: { nextRunAt: 'ASC', id: 'ASC' },
        take: 10,
      });
      for (const { id } of due) await this.refresh(id, now);
    } finally {
      this.polling = false;
    }
  }

  private async claim(id: string, now: Date) {
    return this.db.transaction(async (manager) => {
      const job = await manager.findOne(ScheduledJobEntity, {
        where: { id, taskKind: kind, enabled: true, running: false },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        !job?.tenantId ||
        !job.userId ||
        !job.nextRunAt ||
        job.nextRunAt > now
      )
        return;
      const config = readConfig(job);
      const slot = job.nextRunAt;
      const executionId = digest([
        kind,
        job.tenantId,
        job.id,
        job.version,
        slot.toISOString(),
      ]);
      if (await manager.existsBy(JobExecutionEntity, { id: executionId }))
        return;
      await manager.insert(JobExecutionEntity, {
        id: executionId,
        jobId: job.id,
        tenantId: job.tenantId,
        status: 'running',
        startedAt: now,
        result: String(job.version),
      });
      await manager.update(
        ScheduledJobEntity,
        { id },
        { running: true, nextRunAt: nextSubscriptionRun(config, now) },
      );
      return {
        job,
        config,
        slot,
        executionId,
        actor: { tenantId: job.tenantId, userId: job.userId },
      };
    });
  }

  private async refresh(id: string, now: Date) {
    const claimed = await this.claim(id, now);
    if (!claimed) return;
    const { job, config, slot, executionId, actor } = claimed;
    let latest: LastOutcome = { observedAt: now.toISOString() };
    let disabled = false;
    try {
      let profile: Awaited<
        ReturnType<AnalyticsSubscriptionsService['authorize']>
      >;
      try {
        profile = await this.authorize(actor, config);
      } catch (error) {
        disabled =
          error instanceof ForbiddenException ||
          error instanceof NotFoundException ||
          error instanceof ConflictException;
        latest.code = disabled ? 'authorization_revoked' : 'refresh_failed';
        return;
      }
      const { projectId, sourceId, metricId, freshnessMetricId } = config;
      const window = subscriptionWindow(config, slot);
      const grain =
        config.windowDays > 1 &&
        (profile.metric.grains?.includes('day') ?? true)
          ? 'day'
          : undefined;
      const receipt = await this.analytics.query(actor, projectId, {
        question: profile.metric.label,
        sourceId,
        metric: metricId,
        ...window,
        grain,
      });
      if (
        !('runId' in receipt) ||
        (receipt.result.status !== 'completed' &&
          receipt.result.status !== 'partial')
      ) {
        latest.code = 'refresh_failed';
        return;
      }
      latest.runId = receipt.runId;
      let sourceAsOf: string | undefined;
      if (freshnessMetricId && profile.freshnessMetric) {
        try {
          sourceAsOf = metricValue(
            await this.analytics.query(actor, projectId, {
              question: profile.freshnessMetric.label,
              sourceId,
              metric: freshnessMetricId,
              ...window,
              maxRows: 2,
            }),
          );
        } catch {
          sourceAsOf = undefined;
        }
      }
      const observedAt = new Date(Math.max(now.getTime(), Date.now()));
      const evaluated = evaluateSubscription(
        config,
        metricValue(receipt, window.to),
        sourceAsOf,
        slot,
        observedAt,
      );
      const delayed =
        observedAt.getTime() - slot.getTime() >
        config.maxDelayHours * 3_600_000;
      latest = {
        ...latest,
        ...evaluated,
        freshness: delayed ? 'stale' : evaluated.freshness,
        observedAt: observedAt.toISOString(),
        alert: false,
      };
      if (evaluated.alert && !delayed && config.groupId) {
        try {
          await this.authorize(actor, config);
          await this.groups.sendMessage(
            actor,
            config.groupId,
            {
              projectId,
              mentions: [],
        attachmentRefs: [],
              idempotencyKey: `analytics-alert:${digest([job.id, config.metricId, evaluated.sourceAsOf ?? slot.toISOString()])}`,
              content: `定时分析 · ${config.name}\n指标值 ${evaluated.observedValue} · 数据时间 ${evaluated.sourceAsOf}`,
            },
            async (manager) => {
              await this.requireCurrent(manager, job, executionId);
            },
          );
          latest.alert = true;
        } catch {
          latest.code = 'alert_not_sent';
        }
      }
    } catch {
      latest.code = 'refresh_failed';
    } finally {
      await this.finish(
        job.id,
        job.version,
        executionId,
        latest,
        disabled,
        now,
      );
    }
  }

  private async requireCurrent(
    manager: EntityManager,
    job: ScheduledJobEntity,
    executionId: string,
  ) {
    const current = await manager.findOne(ScheduledJobEntity, {
      where: { id: job.id, taskKind: kind },
      lock: { mode: 'pessimistic_write' },
    });
    if (
      !current?.enabled ||
      !current.running ||
      current.version !== job.version ||
      !(await manager.existsBy(JobExecutionEntity, {
        id: executionId,
        status: 'running',
      }))
    ) {
      throw new ConflictException('订阅已停用或变更');
    }
    if (
      !(await manager.existsBy(BusinessProjectMembers, {
        projectId: readConfig(job).projectId,
        tenantId: job.tenantId!,
        userId: job.userId!,
        status: 'active',
        role: In(['owner', 'admin']),
      }))
    )
      throw new ForbiddenException('订阅成员权限已撤销');
  }

  private async finish(
    jobId: string,
    version: number | undefined,
    executionId: string,
    last: LastOutcome,
    disabled: boolean,
    startedAt: Date,
  ) {
    await this.db.transaction(async (manager) => {
      const current = await manager.findOne(ScheduledJobEntity, {
        where: { id: jobId, taskKind: kind },
        lock: { mode: 'pessimistic_write' },
      });
      const execution = await manager.findOneBy(JobExecutionEntity, {
        id: executionId,
        status: 'running',
      });
      if (!current || !execution) return;
      execution.status = last.runId ? 'completed' : 'failed';
      execution.result = JSON.stringify(last);
      execution.errorMessage = last.code ?? null;
      execution.durationMs = Math.max(0, Date.now() - startedAt.getTime());
      await manager.save(execution);
      current.running = false;
      if (version === current.version) {
        current.lastRun = last.observedAt;
        current.lastResult = execution.result;
        current.lastError = execution.errorMessage;
        current.lastDurationMs = execution.durationMs;
        if (disabled) {
          current.enabled = false;
          current.nextRunAt = null;
        }
      }
      await manager.save(current);
    });
  }

  private async recoverInterrupted(now: Date) {
    const stale = await this.db.manager
      .createQueryBuilder(JobExecutionEntity, 'execution')
      .innerJoin(
        ScheduledJobEntity,
        'job',
        'job.id = execution.jobId AND job.taskKind = :kind',
        { kind },
      )
      .where({
        status: 'running',
        startedAt: LessThan(new Date(now.getTime() - 180_000)),
      })
      .take(20)
      .getMany();
    for (const execution of stale) {
      if (!execution.jobId) continue;
      await this.finish(
        execution.jobId,
        execution.result === null ? undefined : Number(execution.result),
        execution.id,
        { observedAt: now.toISOString(), code: 'refresh_interrupted' },
        false,
        execution.startedAt,
      );
    }
  }

  private async project(
    actor: CollaborationActor,
    projectId: string,
    manage: boolean,
  ) {
    const result = await this.projects.detailWithMember(actor, projectId);
    if (result.project.type !== 'analytics')
      throw new NotFoundException('找不到分析项目');
    if (manage && result.project.status !== 'active')
      throw new ConflictException('项目已归档');
    if (manage && result.member.role === 'member')
      throw new ForbiddenException('项目角色无权管理分析订阅');
    return result;
  }

  private async authorize(
    actor: CollaborationActor,
    config: SubscriptionConfig,
  ) {
    await this.access.requireTenantMember(actor.tenantId, actor.userId);
    await this.project(actor, config.projectId, true);
    const { sources } = await this.analytics.profile(actor, config.projectId);
    const source = sources.find(({ id }) => id === config.sourceId);
    const metric = source?.metrics.find(({ id }) => id === config.metricId);
    const freshnessMetric = source?.metrics.find(
      ({ id }) => id === config.freshnessMetricId,
    );
    if (
      !metric ||
      (config.freshnessMetricId &&
        (!freshnessMetric || metric.id === freshnessMetric.id))
    ) {
      throw new NotFoundException('找不到已授权的订阅指标');
    }
    if (config.groupId) {
      const group = await this.groups.detail(actor, config.groupId);
      if (
        group.status !== 'active' ||
        !(await this.db.manager.existsBy(BusinessProjectLinks, {
          tenantId: actor.tenantId,
          projectId: config.projectId,
          resourceType: 'group',
          resourceId: config.groupId,
        }))
      )
        throw new ForbiddenException('工作群未关联或已归档');
    }
    return { metric, freshnessMetric };
  }

  private view(
    job: ScheduledJobEntity,
    config: SubscriptionConfig,
    canReadSource = true,
  ) {
    const last = outcome(job.lastResult);
    return {
      name: config.name,
      sourceId: config.sourceId,
      metricId: config.metricId,
      freshnessMetricId: config.freshnessMetricId,
      timezone: config.timezone,
      hour: config.hour,
      minute: config.minute,
      weekday: config.weekday,
      windowDays: config.windowDays,
      maxDelayHours: config.maxDelayHours,
      threshold: config.threshold,
      groupId: config.groupId,
      id: job.id,
      enabled: job.enabled,
      nextRunAt: job.nextRunAt,
      status: !job.enabled
        ? 'disabled'
        : job.running
          ? 'running'
          : job.lastError
            ? 'failed'
            : job.lastRun
              ? 'completed'
              : 'scheduled',
      last: canReadSource
        ? last
        : last && {
            observedAt: last.observedAt,
            code: last.code ?? 'source_unavailable',
          },
    };
  }
}
