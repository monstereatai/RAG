import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { AgentActionEntity } from '../../providers/db/entities/agent-action.entity';
import { AgentRunEntity } from '../../providers/db/entities/agent-run.entity';
import { GeneratedArtifactEntity } from '../../providers/db/entities/generated-artifact.entity';
import {
  BusinessProjectLinks,
  BusinessProjectMembers,
  BusinessProjects,
} from '../../providers/db/entities/enterprise-collaboration.entity';
import { LlmProvider } from '../../providers/llm/llm.provider';
import { SkillsService } from '../skills/skills.service';
import { ArtifactsService } from '../artifacts/artifacts.service';
import { parseCollaborationInput } from './collaboration.dto';
import type { CollaborationActor } from './collaboration-access.service';
import { CollaborationGroupsService } from './collaboration-groups.service';
import {
  commerceAgent,
  commerceIntent,
  commerceReport,
  type CommerceQuestion,
  commerceSnapshot,
  type CommerceMetricQuery,
  type CommerceReport,
  type CommerceSaleDraft,
  type CommerceSaleDecision,
  type CommerceSnapshot,
} from './ecommerce-agent.contract';

import {
  calculateEcommerceMetrics,
  ECOMMERCE_METRIC_DEFINITIONS,
} from './ecommerce-metrics';
import { commerceReportRows } from './ecommerce-report-rows';

const target = 'ecommerce-shop-snapshot';
const salesRoute = 'ecommerce_sales';
const hash = (value: string) =>
  createHash('sha256').update(value).digest('hex');
type SalesApproval = {
  projectId: string;
  submittedBy: string;
  draft: CommerceSaleDraft;
  planHash: string;
};
type SalesReceipt = {
  decision: CommerceSaleDecision['decision'];
  decidedBy: string;
  decidedAt: string;
  sourceId?: string;
  saleId?: string;
};
type SnapshotHeader = {
  shop: CommerceSnapshot['shop'];
  asOf: string;
  importId: string;
  digest: string;
};
const snapshotHeader = (
  row: Pick<GeneratedArtifactEntity, 'metadata'>,
): SnapshotHeader => JSON.parse(row.metadata!) as SnapshotHeader;

@Injectable()
export class EcommerceAgentService {
  constructor(
    private readonly db: DataSource,
    private readonly artifacts: ArtifactsService,
    private readonly llm: LlmProvider,
    private readonly skills: SkillsService,
    private readonly groups: CollaborationGroupsService,
  ) {}

  async profile(actor: CollaborationActor, projectId: string) {
    const { project, member } = await this.scope(
      this.db.manager,
      actor,
      projectId,
    );
    return {
      ...commerceAgent,
      model: this.llm.getActiveProviderName(),
      canImport: project.status === 'active' && member.role !== 'member',
    };
  }

  async shops(actor: CollaborationActor, projectId: string) {
    await this.scope(this.db.manager, actor, projectId);
    const rows = await this.sources(this.db.manager, actor, projectId)
      .select(['artifact.id', 'artifact.metadata'])
      .getMany();
    const shops = new Map<string, CommerceSnapshot['shop']>();
    for (const row of rows) {
      const { shop } = snapshotHeader(row);
      if (!shops.has(shop.id)) shops.set(shop.id, shop);
    }
    return {
      items: [...shops.values()].sort((left, right) =>
        left.name.localeCompare(right.name),
      ),
    };
  }

  async importSource(
    actor: CollaborationActor,
    projectId: string,
    requestId: string,
    raw: CommerceSnapshot,
  ) {
    const snapshot = parseCollaborationInput(commerceSnapshot, raw);
    const sourceText = JSON.stringify(snapshot);
    const digest = createHash('sha256').update(sourceText).digest('hex');
    return this.db.transaction(async (manager) => {
      const { project, member } = await this.scope(
        manager,
        actor,
        projectId,
        true,
      );
      if (project.status !== 'active')
        throw new ConflictException('项目已归档');
      if (member.role === 'member')
        throw new ForbiddenException('项目角色无权导入店铺数据');
      const existing = await this.sources(manager, actor, projectId)
        .andWhere('POSITION(:identity IN artifact.metadata) > 0', {
          identity: `"importId":${JSON.stringify(requestId)}`,
        })
        .getOne();
      if (existing) {
        const previous = snapshotHeader(existing);
        if (previous.digest !== digest)
          throw new ConflictException('请求编号已导入其他店铺数据');
        return { id: existing.id, shop: previous.shop, asOf: previous.asOf };
      }
      const current = await this.latest(
        manager,
        actor,
        projectId,
        snapshot.shop.id,
      );
      if (
        current &&
        snapshotHeader(current).shop.currency !== snapshot.shop.currency
      ) {
        throw new ConflictException('店铺币种与已有快照不一致');
      }
      if (current && snapshot.asOf < snapshotHeader(current).asOf) {
        throw new ConflictException('快照日期早于当前店铺数据');
      }
      return this.persistSnapshot(
        manager,
        actor,
        projectId,
        snapshot,
        requestId,
        current,
      );
    });
  }

  async proposeSale(
    actor: CollaborationActor,
    projectId: string,
    draft: CommerceSaleDraft,
  ) {
    return this.db.transaction(async (manager) => {
      const { project } = await this.scope(manager, actor, projectId, true);
      if (project.status !== 'active')
        throw new ConflictException('项目已归档');
      const id = hash(
        JSON.stringify([
          salesRoute,
          actor.tenantId,
          projectId,
          actor.userId,
          draft.requestId,
        ]),
      );
      const previous = await manager.findOneBy(AgentActionEntity, {
        id,
        tenantId: actor.tenantId,
        name: salesRoute,
      });
      const record: SalesApproval = {
        projectId,
        submittedBy: actor.userId,
        draft,
        planHash: hash(JSON.stringify([id, draft])),
      };
      if (previous) {
        if (this.approval(previous).planHash !== record.planHash) {
          throw new ConflictException('请求编号已提交其他销售变更');
        }
        return this.saleView(previous);
      }
      await this.prepareSale(manager, actor, projectId, draft);
      const runId = randomUUID();
      await manager.insert(AgentRunEntity, {
        id: runId,
        threadId: projectId,
        tenantId: actor.tenantId,
        userId: actor.userId,
        mode: 'agentic',
        route: salesRoute,
        status: 'waiting_approval',
        requiresApproval: true,
      });
      const saved = await manager.save(AgentActionEntity, {
        id,
        runId,
        name: salesRoute,
        actionType: 'tool',
        tenantId: actor.tenantId,
        status: 'waiting_approval',
        riskLevel: draft.operation === 'update_sales' ? 'high' : 'medium',
        requiresApproval: true,
        input: JSON.stringify(record),
      });
      return this.saleView(saved);
    });
  }

  async salesApprovals(actor: CollaborationActor, projectId: string) {
    const { member } = await this.scope(this.db.manager, actor, projectId);
    const query = this.scopedSales(this.db.manager, actor, projectId);
    if (member.role === 'member')
      query.andWhere('run.userId = :userId', { userId: actor.userId });
    const actions = await query
      .orderBy('action.createdAt', 'DESC')
      .addOrderBy('action.id', 'DESC')
      .take(100)
      .getMany();
    return {
      items: actions.map((action) => {
        const record = this.saleView(action);
        return {
          ...record,
          canPublishReceipt:
            record.status === 'success' &&
            record.receipt?.decidedBy === actor.userId,
        };
      }),
    };
  }

  async salesApproval(
    actor: CollaborationActor,
    projectId: string,
    id: string,
  ) {
    const { member } = await this.scope(this.db.manager, actor, projectId);
    const action = await this.scopedSales(this.db.manager, actor, projectId)
      .andWhere('action.id = :id', { id })
      .getOne();
    if (!action) throw new NotFoundException('找不到销售审批记录');
    const record = this.saleView(action);
    if (
      member.role === 'member' &&
      record.status !== 'success' &&
      record.submittedBy !== actor.userId
    ) {
      throw new NotFoundException('找不到销售审批记录');
    }
    return record;
  }

  async publishSalesReceipt(
    actor: CollaborationActor,
    projectId: string,
    id: string,
    groupId: string,
  ) {
    const action = await this.salesApproval(actor, projectId, id);
    if (action.status !== 'success' || !action.receipt?.sourceId) {
      throw new ConflictException('销售变更尚未写入');
    }
    if (action.receipt.decidedBy !== actor.userId) {
      throw new ForbiddenException('仅批准人可发布该销售回执');
    }
    const link = `/?${new URLSearchParams({ collaborationProject: projectId, saleApproval: id })}`;
    const message = await this.groups.sendMessage(actor, groupId, {
      projectId,
      mentions: [],
        attachmentRefs: [],
      content: `销售记录已写入 · ${action.draft.sale.id}\n${link}`,
      idempotencyKey: `ecommerce-sale-receipt:${id}`,
    });
    return { message, link };
  }

  async decideSale(
    actor: CollaborationActor,
    projectId: string,
    id: string,
    input: CommerceSaleDecision,
  ) {
    return this.db.transaction(async (manager) => {
      const { project, member } = await this.scope(
        manager,
        actor,
        projectId,
        true,
      );
      if (project.status !== 'active')
        throw new ConflictException('项目已归档');
      if (member.role === 'member')
        throw new ForbiddenException('项目角色无权审批销售变更');
      const action = await this.scopedSales(manager, actor, projectId)
        .andWhere('action.id = :id', { id })
        .getOne();
      if (!action) throw new NotFoundException('找不到销售审批记录');
      const { draft, planHash } = this.approval(action);
      if (planHash !== input.planHash)
        throw new ConflictException('销售变更计划已失效');
      const status = input.decision === 'approve' ? 'success' : 'skipped';
      if (action.status === status) return this.saleView(action);
      if (action.status !== 'waiting_approval')
        throw new ConflictException('销售变更已有审批决定');
      const receipt: SalesReceipt = {
        decision: input.decision,
        decidedBy: actor.userId,
        decidedAt: new Date().toISOString(),
      };
      if (input.decision === 'approve') {
        const { source, snapshot } = await this.prepareSale(
          manager,
          actor,
          projectId,
          draft,
        );
        const next = await this.persistSnapshot(
          manager,
          actor,
          projectId,
          snapshot,
          action.id,
          source,
        );
        receipt.sourceId = next.id;
        receipt.saleId = draft.sale.id;
        action.approvedBy = actor.userId;
      }
      action.status = status;
      action.output = JSON.stringify(receipt);
      await manager.save(AgentActionEntity, action);
      await manager.update(
        AgentRunEntity,
        { id: action.runId, tenantId: actor.tenantId },
        {
          status: status === 'success' ? 'completed' : 'cancelled',
          requiresApproval: false,
          finishedAt: new Date(),
          resultSummary:
            status === 'success' ? '销售变更已写入店铺快照' : '销售变更已驳回',
        },
      );
      return this.saleView(action);
    });
  }

  private scopedSales(
    manager: EntityManager,
    actor: CollaborationActor,
    projectId: string,
  ) {
    return manager
      .getRepository(AgentActionEntity)
      .createQueryBuilder('action')
      .innerJoin(
        AgentRunEntity,
        'run',
        'run.id = action.runId AND run.tenantId = action.tenantId AND run.threadId = :projectId AND run.route = :route',
        { projectId, route: salesRoute },
      )
      .where('action.tenantId = :tenantId AND action.name = :route', {
        tenantId: actor.tenantId,
        route: salesRoute,
      });
  }

  private approval(action: AgentActionEntity): SalesApproval {
    return JSON.parse(action.input!) as SalesApproval;
  }

  private saleView(action: AgentActionEntity) {
    const record = this.approval(action);
    return {
      ...record,
      id: action.id,
      runId: action.runId,
      status: action.status,
      riskLevel: action.riskLevel,
      receipt: action.output
        ? (JSON.parse(action.output) as SalesReceipt)
        : null,
    };
  }

  private async prepareSale(
    manager: EntityManager,
    actor: CollaborationActor,
    projectId: string,
    draft: CommerceSaleDraft,
  ) {
    const source = await this.latest(manager, actor, projectId, draft.shopId);
    if (!source) throw new NotFoundException('该店铺不存在或未授权');
    if (source.id !== draft.expectedSourceId)
      throw new ConflictException('店铺快照已更新，请重新提交销售变更');
    const snapshot = this.decodeSnapshot(source, draft.shopId);
    if (draft.currency !== snapshot.shop.currency)
      throw new ConflictException('销售记录币种与店铺不一致');
    const exists = snapshot.sales.some((item) => item.id === draft.sale.id);
    if (exists === (draft.operation === 'create_sales'))
      throw new ConflictException('销售编号与所选操作不匹配');
    const sales = exists
      ? snapshot.sales.map((item) =>
          item.id === draft.sale.id ? draft.sale : item,
        )
      : [...snapshot.sales, draft.sale];
    return {
      source,
      snapshot: parseCollaborationInput(commerceSnapshot, {
        ...snapshot,
        sales,
        asOf: draft.sale.day > snapshot.asOf ? draft.sale.day : snapshot.asOf,
      }),
    };
  }

  private async persistSnapshot(
    manager: EntityManager,
    actor: CollaborationActor,
    projectId: string,
    snapshot: CommerceSnapshot,
    importId: string,
    previous?: GeneratedArtifactEntity | null,
  ) {
    const sourceText = JSON.stringify(snapshot);
    const artifact = await this.artifacts.createStudioVersion(
      {
        tenantId: actor.tenantId,
        ownerUserId: actor.userId,
        threadId: projectId,
        title: `${snapshot.shop.name} · ${snapshot.asOf}`,
        kind: 'json',
        filename: 'shop-snapshot.json',
        body: Buffer.from(sourceText),
        sourceText,
        contentType: 'application/json',
        metadata: {
          target,
          shopId: snapshot.shop.id,
          shop: snapshot.shop,
          asOf: snapshot.asOf,
          importId,
          digest: hash(sourceText),
          ...(previous && { parentSourceId: previous.id }),
        },
      },
      manager,
    );
    if (previous) {
      await manager.update(
        GeneratedArtifactEntity,
        { id: artifact.id, tenantId: actor.tenantId },
        {
          createdAt: new Date(
            Math.max(Date.now(), previous.createdAt.getTime() + 1),
          ),
        },
      );
    }
    await manager.save(BusinessProjectLinks, {
      id: randomUUID(),
      tenantId: actor.tenantId,
      projectId,
      resourceType: 'artifact',
      resourceId: artifact.id,
      sourceMessageId: null,
    });
    return { id: artifact.id, shop: snapshot.shop, asOf: snapshot.asOf };
  }

  async report(
    actor: CollaborationActor,
    projectId: string,
    query: CommerceReport,
  ) {
    const { source, snapshot } = await this.readSnapshot(
      actor,
      projectId,
      query.shopId,
      query.sourceId,
    );
    const { totals, items, truncated, page } = commerceReportRows(
      snapshot,
      query,
    );
    const metricLabel = { sales: '销售', orders: '订单', products: '商品' }[
      query.metric
    ];
    return {
      agentId: commerceAgent.id,
      shopId: snapshot.shop.id,
      currency: snapshot.shop.currency,
      asOf: snapshot.asOf,
      sourceId: source.id,
      metric: query.metric,
      totals,
      summary: `${snapshot.shop.name}匹配 ${totals.records} 条${metricLabel}记录。`,
      items,
      truncated,
      page,
    };
  }

  async metrics(
    actor: CollaborationActor,
    projectId: string,
    query: CommerceMetricQuery,
  ) {
    const { source, snapshot } = await this.readSnapshot(
      actor,
      projectId,
      query.shopId,
      query.sourceId,
    );
    return {
      agentId: commerceAgent.id,
      shopId: snapshot.shop.id,
      shopName: snapshot.shop.name,
      sourceId: source.id,
      definitions: ECOMMERCE_METRIC_DEFINITIONS,
      ...calculateEcommerceMetrics(snapshot, query),
    };
  }

  async publishMetrics(
    actor: CollaborationActor,
    projectId: string,
    groupId: string,
    query: CommerceMetricQuery & { sourceId: string },
  ) {
    const metrics = await this.metrics(actor, projectId, query);
    const queryString = new URLSearchParams({
      collaborationProject: projectId,
      commerceShop: metrics.shopId,
      commerceSource: metrics.sourceId,
      commerceFrom: query.from ?? '',
      commerceTo: query.to ?? '',
    }).toString();
    const link = `/?${queryString}`;
    const { totals, currency, range } = metrics;
    const format = new Intl.NumberFormat('zh-CN', {
      style: 'currency',
      currency,
    });
    const amount = (minor: number) =>
      format.format(
        minor / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2),
      );
    const content = [
      `电商经营指标 · ${metrics.shopName}`,
      `日期 ${range.from ?? '未指定'} 至 ${range.to} · 快照截至 ${metrics.asOf} · ${metrics.metricVersion}`,
      range.outsideSnapshot
        ? '该日期范围超出快照'
        : `净销售额 ${amount(totals.netSalesMinor)} ${currency} · 销量 ${totals.unitsSold} · 订单 ${totals.orderCount}`,
      !range.outsideSnapshot && totals.averagePaidOrderValueMinor !== null
        ? `已付客单价 ${amount(totals.averagePaidOrderValueMinor)} ${currency}`
        : null,
      link,
    ]
      .filter((line) => line !== null)
      .join('\n');
    const message = await this.groups.sendMessage(actor, groupId, {
      projectId,
      mentions: [],
        attachmentRefs: [],
      content,
      idempotencyKey: `ecommerce-metrics:${hash(`${metrics.metricVersion}:${queryString}`)}`,
    });
    return { message, link };
  }

  private async readSnapshot(
    actor: CollaborationActor,
    projectId: string,
    shopId: string,
    sourceId?: string,
  ) {
    await this.scope(this.db.manager, actor, projectId);
    const source = await this.latest(
      this.db.manager,
      actor,
      projectId,
      shopId,
      sourceId,
    );
    if (!source) throw new NotFoundException('该店铺不存在或未授权');
    return { source, snapshot: this.decodeSnapshot(source, shopId) };
  }

  private decodeSnapshot(source: GeneratedArtifactEntity, shopId: string) {
    const stored = snapshotHeader(source);
    if (
      hash(source.sourceText) !== stored.digest ||
      stored.shop.id !== shopId
    ) {
      throw new ConflictException('店铺快照的内容与授权记录不匹配');
    }
    return commerceSnapshot.parse(JSON.parse(source.sourceText) as unknown);
  }

  async ask(
    actor: CollaborationActor,
    projectId: string,
    input: CommerceQuestion,
  ) {
    await this.scope(this.db.manager, actor, projectId);
    if (!(await this.latest(this.db.manager, actor, projectId, input.shopId))) {
      throw new NotFoundException('该店铺不存在或未授权');
    }
    if (
      /^(?:(?:请|帮我|请帮我)\s*)?(?:录入|补录|修改|调价|改价|删除|取消订单|发布|批量更新|(?:create|update|delete|cancel|publish)\b)/i.test(
        input.question,
      )
    ) {
      throw new ConflictException(
        '店铺数据写入需要单独审批，查询入口未执行写入',
      );
    }
    const intent = await this.resolveIntent(input.question);
    if (intent?.operation === 'write') {
      throw new ConflictException(
        '店铺数据写入需要单独审批，查询入口未执行写入',
      );
    }
    if (intent?.operation !== 'read') {
      throw new BadRequestException(
        '请明确选择销售、订单或商品查询，并使用日期字段限制区间',
      );
    }
    return this.report(
      actor,
      projectId,
      parseCollaborationInput(commerceReport, {
        shopId: input.shopId,
        metric: intent.metric,
        from: input.from,
        to: input.to,
      }),
    );
  }

  private async resolveIntent(question: string) {
    try {
      const enabled = new Set<string>(commerceAgent.skills);
      const instructions = (await this.skills.list())
        .filter((skill) => enabled.has(skill.name))
        .map((skill) => ({
          name: skill.name,
          instructions: skill.content.slice(0, 1200),
        }));
      const response = await this.llm.invoke(
        [
          {
            role: 'system',
            content: `可用电商技能：${JSON.stringify(instructions)}\n仅把用户问题分类为 JSON。查询销售、订单或商品分别返回 {"operation":"read","metric":"sales|orders|products"}（metric 只能选一个值）。要求实际修改数据返回 {"operation":"write"}。无法用一个报表回答返回 {"operation":"unsupported"}。不要输出任何其他字段、数据或代码。只做分类，不执行操作。`,
          },
          { role: 'user', content: question },
        ],
        { signal: AbortSignal.timeout(8000) },
      );
      const parsed = commerceIntent.safeParse(JSON.parse(response) as unknown);
      if (parsed.success) return parsed.data;
    } catch {
      // The local classifier covers explicit single-metric queries when the model is unavailable.
    }
    const matches = [
      ['sales', /销售|营收|销售额|\b(?:sales|revenue)\b/i],
      ['orders', /订单|\borders?\b/i],
      ['products', /商品|库存|\b(?:products?|inventory|stock)\b/i],
    ] as const;
    const selected = matches.filter(([, pattern]) => pattern.test(question));
    return selected.length === 1
      ? { operation: 'read' as const, metric: selected[0][0] }
      : null;
  }

  private sources(
    manager: EntityManager,
    actor: CollaborationActor,
    projectId: string,
  ) {
    return manager
      .getRepository(GeneratedArtifactEntity)
      .createQueryBuilder('artifact')
      .innerJoin(
        BusinessProjectLinks.options.name,
        'link',
        'link.tenantId = artifact.tenantId AND link.resourceId = artifact.id AND link.projectId = :projectId AND link.resourceType = :resourceType',
        { projectId, resourceType: 'artifact' },
      )
      .where(
        'artifact.tenantId = :tenantId AND artifact.threadId = :projectId',
        { tenantId: actor.tenantId, projectId },
      )
      .andWhere('artifact.status = :status AND artifact.kind = :kind', {
        status: 'ready',
        kind: 'json',
      })
      .andWhere('POSITION(:signature IN artifact.metadata) > 0', {
        signature: `"target":${JSON.stringify(target)}`,
      })
      .orderBy('artifact.createdAt', 'DESC')
      .addOrderBy('artifact.id', 'DESC');
  }

  private latest(
    manager: EntityManager,
    actor: CollaborationActor,
    projectId: string,
    shopId: string,
    sourceId?: string,
  ) {
    const query = this.sources(manager, actor, projectId).andWhere(
      'POSITION(:shop IN artifact.metadata) > 0',
      {
        shop: `"shopId":${JSON.stringify(shopId)}`,
      },
    );
    if (sourceId) query.andWhere('artifact.id = :sourceId', { sourceId });
    return query.limit(1).getOne();
  }

  private async scope(
    manager: EntityManager,
    actor: CollaborationActor,
    projectId: string,
    lock = false,
  ) {
    const project = await manager.findOne(BusinessProjects, {
      where: { id: projectId, tenantId: actor.tenantId, type: 'ecommerce' },
      ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
    const member =
      project &&
      (await manager.findOneBy(BusinessProjectMembers, {
        tenantId: actor.tenantId,
        projectId,
        userId: actor.userId,
        status: 'active',
      }));
    if (!project || !member)
      throw new NotFoundException('电商项目不存在或不可访问');
    return { project, member };
  }
}
