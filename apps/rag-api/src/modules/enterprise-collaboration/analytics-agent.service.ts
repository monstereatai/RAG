import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GatewayTimeoutException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { z } from 'zod';
import { AgentActionEntity } from '../../providers/db/entities/agent-action.entity';
import { AgentRunEntity } from '../../providers/db/entities/agent-run.entity';
import { AgentTaskEntity } from '../../providers/db/entities/agent-task.entity';
import { BusinessProjectLinks } from '../../providers/db/entities/enterprise-collaboration.entity';
import {
  CollaborationAccessService,
  type CollaborationActor,
} from './collaboration-access.service';
import { resourceId } from './collaboration.dto';
import { BusinessProjectsService } from './business-projects.service';
import {
  analyticsMaxRows,
  analyticsScopeFingerprint,
  AnalyticsText2SqlClient,
  AnalyticsText2SqlFailure,
  type AnalyticsGatewaySource,
} from './analytics-text2sql.client';
import {
  analyticsSemanticDataset,
  analyticsSemanticQuestion,
  resolveAnalyticsSemantics,
  type AnalyticsSemanticResolution,
} from './analytics-semantics';

import {
  buildAnalyticsReport,
  exportAnalyticsReport,
  type AnalyticsReport,
  type AnalyticsReportFormat,
} from './analytics-report';

const route = 'project_text2sql';
export const analyticsQuery = analyticsSemanticQuestion
  .omit({ datasetId: true })
  .extend({
    sourceId: resourceId.optional(),
    maxRows: z.number().int().min(1).max(analyticsMaxRows).optional(),
  })
  .strict();
const manualSqlText = z
  .string()
  .trim()
  .min(1)
  .refine((value) => Buffer.byteLength(value) <= 16_384);
export const analyticsSqlPreview = z
  .object({
    sourceId: resourceId,
    sql: manualSqlText,
    maxRows: z.number().int().min(1).max(analyticsMaxRows),
  })
  .strict();
export const analyticsSqlExecution = analyticsSqlPreview.extend({
  ticket: z
    .string()
    .max(24_000)
    .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/u),
});
const previewLifetimeMs = 5 * 60_000;
const previewProof = z
  .object({
    sql: manualSqlText,
    maxRows: z.number().int().min(1).max(analyticsMaxRows),
    expires: z.number().int(),
  })
  .strict();

const sourceDefinition = z
  .object({
    tenantId: resourceId,
    projectId: resourceId,
    id: resourceId,
    label: z.string().trim().min(1).max(120),
    endpoint: z.url(),
    credentialEnv: z
      .string()
      .regex(/^TEXT2SQL_CREDENTIAL_[A-Z][A-Z0-9_]{0,79}$/),
    boundary: z.literal('isolated_readonly_gateway'),
    allowManualSql: z.boolean().optional(),
    catalog: analyticsSemanticDataset,
  })
  .strict();

type Source = z.infer<typeof sourceDefinition>;
type ResolvedQuery = Extract<
  AnalyticsSemanticResolution,
  { status: 'resolved' }
>;

function dataQuestion(
  source: Source,
  scope: ResolvedQuery,
  fields: z.infer<typeof analyticsQuery>['fields'],
) {
  const metric = source.catalog.metrics.find(({ id }) => id === scope.metricId);
  if (!metric) throw new ServiceUnavailableException('数据源指标配置无效');
  const dimensions =
    source.catalog.dimensions?.filter(({ id }) =>
      scope.dimensionIds.includes(id),
    ) ?? [];
  const request = JSON.stringify({
    metric: {
      id: metric.id,
      label: metric.label,
      definition: metric.definition,
      fields: metric.fields ?? [],
    },
    dimensions: dimensions.map(({ id, label, field }) => ({
      id,
      label,
      field,
    })),
    fields: fields ?? [],
    ...(scope.grain ? { grain: scope.grain } : {}),
    ...(scope.from || scope.to
      ? { period: { from: scope.from, to: scope.to, inclusive: true } }
      : {}),
  });
  const aliases = [
    '指标值别名 metric_value。',
    scope.grain && '按周期聚合，周期起始日用 YYYY-MM-DD 表示并命名 period。',
    dimensions.length === 1 && '唯一分项命名 segment。',
  ]
    .filter(Boolean)
    .join('');
  const question = `只读查询。请按已授权的指标、维度和日期计算并返回表格，不查询其他口径。${aliases}
${request}`;
  if (question.length > 2_000)
    throw new BadRequestException('已选指标和维度超出查询预算');
  const metricRevision = createHash('sha256')
    .update(JSON.stringify(metric))
    .digest('hex');
  return {
    question,
    metricRevision,
    additive: metric.additive === true,
    grain: scope.grain,
  };
}
type AnalyticsResult =
  | Awaited<ReturnType<AnalyticsText2SqlClient['query']>>
  | { status: 'failed'; code: AnalyticsText2SqlFailure['code'] };
const scopeKey = ({ tenantId, projectId, id }: Source) =>
  JSON.stringify([tenantId, projectId, id]);

function supportsManualSql(source: Source) {
  return (
    source.allowManualSql === true &&
    !source.catalog.dateBounds?.from &&
    !source.catalog.dateBounds?.to
  );
}

function signSqlPreview(
  gateway: AnalyticsGatewaySource,
  actor: CollaborationActor,
  input: z.infer<typeof analyticsSqlPreview>,
  encoded: string,
) {
  return createHmac('sha256', gateway.credential)
    .update(
      JSON.stringify([
        'analytics-sql-preview-v1',
        actor.tenantId,
        actor.userId,
        gateway.endpoint,
        gateway.scopeFingerprint,
        input.sourceId,
        input.sql,
        input.maxRows,
        encoded,
      ]),
    )
    .digest();
}

function configuredSources(raw: string | undefined): Source[] {
  if (!raw) return [];
  try {
    const sources = z
      .array(sourceDefinition)
      .max(100)
      .parse(JSON.parse(raw) as unknown);
    const endpoints = new Set<string>();
    const keys = new Set<string>();
    return sources.map((source) => {
      const endpoint = new URL(source.endpoint);
      const loopback = ['127.0.0.1', '[::1]'].includes(endpoint.hostname);
      if (
        (endpoint.protocol !== 'https:' &&
          !(loopback && endpoint.protocol === 'http:')) ||
        endpoint.username ||
        endpoint.password ||
        endpoint.search ||
        endpoint.hash ||
        endpoint.pathname !== '/api/v1/query' ||
        endpoints.has(endpoint.href) ||
        keys.has(scopeKey(source)) ||
        source.id !== source.catalog.id
      )
        throw new Error('Invalid source');
      endpoints.add(endpoint.href);
      keys.add(scopeKey(source));
      return { ...source, endpoint: endpoint.href };
    });
  } catch {
    throw new ServiceUnavailableException('数据分析服务配置无效');
  }
}

@Injectable()
export class AnalyticsAgentService {
  private readonly inFlight = new Set<string>();

  constructor(
    private readonly db: DataSource,
    private readonly projects: BusinessProjectsService,
    private readonly access: CollaborationAccessService,
    private readonly config: ConfigService,
    private readonly client: AnalyticsText2SqlClient,
  ) {}

  async profile(actor: CollaborationActor, projectId: string) {
    const { project, member } = await this.requireProject(
      actor,
      projectId,
      false,
    );
    return {
      id: 'project-data-analyst',
      name: '数据分析 Agent',
      engine: 'Text2SQL',
      ...(member.role !== 'member' && project.status === 'active'
        ? { canSchedule: true }
        : {}),
      sources: this.sources(actor, projectId).map((source) => ({
        id: source.id,
        label: source.label,
        ...(member.role !== 'member' &&
        project.status === 'active' &&
        supportsManualSql(source)
          ? { manualSql: true }
          : {}),
        metrics: source.catalog.metrics.map(
          ({ id, label, definition, requiresTimeRange, grains }) => ({
            id,
            label,
            definition,
            requiresTimeRange,
            grains: grains ?? source.catalog.grains,
          }),
        ),
        dimensions:
          source.catalog.dimensions?.map(({ id, label }) => ({ id, label })) ??
          [],
      })),
      maxRows: analyticsMaxRows,
    };
  }

  async query(
    actor: CollaborationActor,
    projectId: string,
    input: z.infer<typeof analyticsQuery>,
  ) {
    await this.requireProject(actor, projectId, true);
    const sources = this.sources(actor, projectId);
    if (input.sourceId && !sources.some(({ id }) => id === input.sourceId)) {
      throw new NotFoundException('找不到已授权的分析数据源');
    }
    const scope = resolveAnalyticsSemantics(
      sources.map(({ catalog }) => catalog),
      {
        ...input,
        datasetId: input.sourceId,
      },
      new Date().toISOString().slice(0, 10),
    );
    if (scope.status === 'clarification_required')
      return { projectId, result: scope };
    const source = this.source(actor, projectId, scope.datasetId);
    const query = dataQuestion(source, scope, input.fields);
    const gateway = this.gateway(source);
    const maxRows = input.maxRows ?? analyticsMaxRows;
    return this.withExecutionLock(source, () =>
      this.execute(
        actor,
        projectId,
        source,
        query,
        scope,
        maxRows,
        (sessionId) =>
          this.client.query(gateway, {
            question: query.question,
            sessionId,
            maxRows,
          }),
      ),
    );
  }

  async previewSql(
    actor: CollaborationActor,
    projectId: string,
    input: z.infer<typeof analyticsSqlPreview>,
  ) {
    const source = await this.requireManualSource(
      actor,
      projectId,
      input.sourceId,
      true,
    );
    const gateway = this.gateway(source);
    try {
      const approved = await this.client.previewSql(
        gateway,
        input.sql,
        input.maxRows,
      );
      const expires = Date.now() + previewLifetimeMs;
      const encoded = Buffer.from(
        JSON.stringify({ ...approved, expires }),
      ).toString('base64url');
      const signature = signSqlPreview(gateway, actor, input, encoded).toString(
        'base64url',
      );
      return {
        normalizedSql: approved.sql,
        maxRows: approved.maxRows,
        expiresAt: new Date(expires).toISOString(),
        ticket: `${encoded}.${signature}`,
      };
    } catch (error) {
      if (error instanceof AnalyticsText2SqlFailure) {
        if (error.code === 'denied')
          throw new ForbiddenException('查询未通过只读安全检查');
        if (error.code === 'query_rejected')
          throw new BadRequestException('查询语法或参数未通过安全检查');
        if (error.code === 'timeout')
          throw new GatewayTimeoutException('SQL 预检超时');
      }
      throw new ServiceUnavailableException('SQL 预检暂不可用');
    }
  }

  async executeSql(
    actor: CollaborationActor,
    projectId: string,
    input: z.infer<typeof analyticsSqlExecution>,
  ) {
    const source = await this.requireManualSource(
      actor,
      projectId,
      input.sourceId,
      true,
    );
    const gateway = this.gateway(source);
    const [encoded, signature] = input.ticket.split('.');
    const submitted = Buffer.from(signature, 'base64url');
    const expected = signSqlPreview(gateway, actor, input, encoded);
    if (
      submitted.toString('base64url') !== signature ||
      submitted.length !== expected.length ||
      !timingSafeEqual(submitted, expected)
    ) {
      throw new ConflictException('SQL、数据范围或行数已变化，请重新预检');
    }
    const approved = previewProof.parse(
      JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as unknown,
    );
    if (approved.expires <= Date.now())
      throw new ConflictException('SQL 预检已过期，请重新预检');
    return this.withExecutionLock(source, () =>
      this.execute(
        actor,
        projectId,
        source,
        {
          question: approved.sql,
          metricRevision: gateway.scopeFingerprint,
          additive: false,
          grain: undefined,
        },
        undefined,
        approved.maxRows,
        (sessionId) =>
          this.client.executeSql(
            gateway,
            approved.sql,
            approved.maxRows,
            sessionId,
          ),
      ),
    );
  }

  private async withExecutionLock<T>(
    source: Source,
    operation: () => Promise<T>,
  ): Promise<T> {
    const key = scopeKey(source);
    if (this.inFlight.has(key))
      throw new ConflictException('该数据源有查询正在执行');
    this.inFlight.add(key);
    try {
      return await operation();
    } finally {
      this.inFlight.delete(key);
    }
  }

  private gateway(source: Source): AnalyticsGatewaySource {
    const credential = this.config.get<string>(source.credentialEnv)?.trim();
    if (!credential || !/^[A-Za-z0-9._~+/=-]{1,4096}$/.test(credential)) {
      throw new ServiceUnavailableException('数据源尚未配置查询凭证');
    }
    return {
      endpoint: source.endpoint,
      credential,
      scopeFingerprint: analyticsScopeFingerprint(source),
    };
  }

  async receipt(actor: CollaborationActor, projectId: string, runId: string) {
    await this.requireProject(actor, projectId, false);
    const run = await this.db.manager.findOneBy(AgentRunEntity, {
      id: runId,
      route,
      threadId: projectId,
      tenantId: actor.tenantId,
      userId: actor.userId,
    });
    if (!run) throw new NotFoundException('找不到分析执行记录');
    const action = await this.db.manager.findOneBy(AgentActionEntity, {
      runId,
      name: route,
      tenantId: actor.tenantId,
    });
    const task = await this.db.manager.findOneBy(AgentTaskEntity, {
      runId,
      role: route,
      tenantId: actor.tenantId,
      ownerUserId: actor.userId,
    });
    if (!action?.input || !action.output || !task)
      throw new NotFoundException('找不到分析执行回执');
    const { sourceId, semanticScope, mode } = z
      .object({
        sourceId: resourceId,
        semanticScope: z.unknown().optional(),
        mode: z.literal('manual_sql').optional(),
      })
      .parse(JSON.parse(action.input) as unknown);
    if (mode) await this.requireManualSource(actor, projectId, sourceId, false);
    else this.source(actor, projectId, sourceId);
    const stored = JSON.parse(action.output) as
      | AnalyticsResult
      | { result: AnalyticsResult; report: AnalyticsReport | null };
    const { result, report } =
      'result' in stored ? stored : { result: stored, report: null };
    return {
      projectId,
      runId,
      taskId: task.id,
      sourceId,
      semanticScope,
      ...(mode ? { mode } : {}),
      result,
      report,
    };
  }

  async report(
    actor: CollaborationActor,
    projectId: string,
    runId: string,
    format: AnalyticsReportFormat,
    resultIndex: number,
  ) {
    const receipt = await this.receipt(actor, projectId, runId);
    if (!receipt.report || receipt.result.status === 'failed')
      throw new NotFoundException('该执行没有可下载的报告');
    const document = exportAnalyticsReport({
      ...receipt,
      report: receipt.report,
      result: receipt.result,
      format,
      resultIndex,
    });
    if (!document) throw new NotFoundException('找不到可下载的查询结果');
    return document;
  }

  private async execute(
    actor: CollaborationActor,
    projectId: string,
    source: Source,
    query: ReturnType<typeof dataQuestion>,
    semanticScope: ResolvedQuery | undefined,
    maxRows: number,
    run: (sessionId: string) => ReturnType<AnalyticsText2SqlClient['query']>,
  ) {
    const mode = semanticScope ? undefined : 'manual_sql';
    const runId = randomUUID();
    const taskId = randomUUID();
    const started = Date.now();
    const scope = { threadId: projectId, tenantId: actor.tenantId };
    await this.db.transaction(async (manager) => {
      await manager.insert(AgentRunEntity, {
        ...scope,
        id: runId,
        userId: actor.userId,
        mode: 'agentic',
        route,
        status: 'running',
        maxSteps: 1,
        maxToolCalls: 1,
        maxDelegations: 0,
      });
      await manager.insert(AgentTaskEntity, {
        ...scope,
        id: taskId,
        runId,
        ownerUserId: actor.userId,
        role: route,
        title: '数据分析',
        status: 'running',
      });
      await manager.insert(BusinessProjectLinks, [
        {
          id: randomUUID(),
          tenantId: actor.tenantId,
          projectId,
          resourceType: 'run',
          resourceId: runId,
        },
        {
          id: randomUUID(),
          tenantId: actor.tenantId,
          projectId,
          resourceType: 'task',
          resourceId: taskId,
        },
      ]);
    });
    let result: AnalyticsResult;
    try {
      result = await run(runId);
    } catch (error) {
      result = {
        status: 'failed',
        code:
          error instanceof AnalyticsText2SqlFailure
            ? error.code
            : 'unavailable',
      };
    }
    const report =
      result.status === 'failed' ? null : buildAnalyticsReport(result, query);
    const status = result.status === 'failed' ? 'failed' : 'completed';
    const errorMessage = result.status === 'failed' ? result.code : null;
    const finishedAt = new Date();
    await this.db.transaction(async (manager) => {
      await manager.insert(AgentActionEntity, {
        id: randomUUID(),
        tenantId: actor.tenantId,
        runId,
        name: route,
        actionType: 'tool',
        status: status === 'completed' ? 'success' : 'failed',
        durationMs: finishedAt.getTime() - started,
        input: JSON.stringify({
          sourceId: source.id,
          maxRows,
          semanticScope,
          mode,
          question: query.question,
        }),
        output: JSON.stringify({ result, report }),
      });
      await manager.update(
        AgentRunEntity,
        { id: runId, tenantId: actor.tenantId },
        {
          status,
          errorMessage,
          finishedAt,
          actionCount: 1,
          toolCallCount: 1,
        },
      );
      await manager.update(
        AgentTaskEntity,
        { id: taskId, tenantId: actor.tenantId },
        { status, errorMessage },
      );
    });
    await this.access.requireTenantMember(actor.tenantId, actor.userId);
    if (mode) await this.requireManualSource(actor, projectId, source.id, true);
    else {
      await this.requireProject(actor, projectId, true);
      this.source(actor, projectId, source.id);
    }
    return {
      projectId,
      runId,
      taskId,
      sourceId: source.id,
      semanticScope,
      ...(mode ? { mode } : {}),
      result,
      report,
    };
  }

  private sources(actor: CollaborationActor, projectId: string) {
    return configuredSources(
      this.config.get<string>('TEXT2SQL_PROJECT_SOURCES'),
    ).filter(
      (source) =>
        source.tenantId === actor.tenantId && source.projectId === projectId,
    );
  }

  private source(
    actor: CollaborationActor,
    projectId: string,
    sourceId: string,
  ) {
    const source = this.sources(actor, projectId).find(
      ({ id }) => id === sourceId,
    );
    if (!source) throw new NotFoundException('找不到已授权的分析数据源');
    return source;
  }

  private async requireManualSource(
    actor: CollaborationActor,
    projectId: string,
    sourceId: string,
    writable: boolean,
  ) {
    const { member } = await this.requireProject(actor, projectId, writable);
    if (member.role === 'member')
      throw new ForbiddenException('项目角色无权编辑 SQL');
    const source = this.source(actor, projectId, sourceId);
    if (!supportsManualSql(source))
      throw new ForbiddenException('数据源未授权手动 SQL');
    return source;
  }

  private async requireProject(
    actor: CollaborationActor,
    projectId: string,
    writable: boolean,
  ) {
    const { project, member } = await this.projects.detailWithMember(
      actor,
      projectId,
    );
    if (project.type !== 'analytics')
      throw new NotFoundException('找不到分析项目');
    if (writable && project.status !== 'active')
      throw new ConflictException('项目已归档');
    return { project, member };
  }
}
