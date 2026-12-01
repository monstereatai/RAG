/**
 * After IM ack: plan tenant-scoped RAG or internal system (business API) access.
 * Pure planner — Nest ChatService fulfills rag_query; system_query may be ready inline.
 */

import { executeControlledQuery } from './controlled-business-write';

export type ImFollowUpAccessKind = 'rag_query' | 'system_query';

export type ImFollowUpAccessStatus = 'planned' | 'ready' | 'needs_entity';

export interface ImFollowUpAccess {
  kind: ImFollowUpAccessKind;
  status: ImFollowUpAccessStatus;
  query: string;
  tenantId: string;
  projectId?: string;
  toolId?: string;
  filters?: Record<string, unknown>;
  /** Short ack / second-reply text when system rows or receipt are ready. */
  previewText?: string;
  reason: string;
}

export type ImAccessIntent = 'knowledge' | 'system_read' | 'business_write';

/** Lightweight intent for IM follow-up routing (not a second Agent Core). */
export function detectImAccessIntent(text: string): ImAccessIntent {
  const t = text.trim();
  if (/(录入|写入|创建销售|补录|上报|修改订单)/.test(t)) {
    return 'business_write';
  }
  if (/(查询|统计|分析|指标|多少|销量|营收|报表)/.test(t)) {
    return 'system_read';
  }
  if (/(怎么|如何|什么|为什么|文档|知识|规范|流程|政策|说明)/.test(t)) {
    return 'knowledge';
  }
  // Default: internal Q&A → authorized RAG, never invent company facts offline.
  return 'knowledge';
}

export function planImFollowUpAccess(input: {
  text: string;
  tenantId: string;
  resolveStatus: string;
  projectId?: string;
  entityId?: string;
  systemQuery?: {
    toolId: string;
    projectId: string;
    filters: Record<string, unknown>;
    rows: Array<Record<string, unknown>>;
    receipt: { receiptId: string; status: string };
  };
  missingFields?: string[];
}): ImFollowUpAccess {
  const intent = detectImAccessIntent(input.text);
  const query = input.text.trim();

  if (input.systemQuery) {
    const rows = input.systemQuery.rows.length;
    return {
      kind: 'system_query',
      status: 'ready',
      query,
      tenantId: input.tenantId,
      projectId: input.systemQuery.projectId,
      toolId: input.systemQuery.toolId,
      filters: { ...input.systemQuery.filters },
      previewText: `系统已查询 ${input.systemQuery.toolId}（${rows} 条，receipt=${input.systemQuery.receipt.receiptId}）`,
      reason: 'controlled_business_query',
    };
  }

  if (input.resolveStatus === 'resolved' && input.projectId) {
    const wantsSystem =
      intent === 'system_read' ||
      (intent === 'business_write' && !input.missingFields?.length);
    if (wantsSystem) {
      const executed = executeControlledQuery({
        toolId: 'ecommerce.query',
        projectId: input.projectId,
        filters: input.entityId ? { shopId: input.entityId } : {},
        actorId: 'im-inbound',
      });
      return {
        kind: 'system_query',
        status: 'ready',
        query,
        tenantId: input.tenantId,
        projectId: executed.projectId,
        toolId: executed.toolId,
        filters: { ...executed.filters },
        previewText: `系统已查询 ${executed.toolId}（${executed.rows.length} 条，receipt=${executed.receipt.receiptId}）`,
        reason: 'resolved_entity_system_query',
      };
    }
    return {
      kind: 'rag_query',
      status: 'planned',
      query,
      tenantId: input.tenantId,
      projectId: input.projectId,
      reason: input.missingFields?.length
        ? 'rag_assist_while_field_clarify'
        : 'tenant_authorized_rag',
    };
  }

  if (intent === 'system_read') {
    return {
      kind: 'system_query',
      status: 'needs_entity',
      query,
      tenantId: input.tenantId,
      reason: 'system_query_awaits_project_entity',
    };
  }

  return {
    kind: 'rag_query',
    status: 'planned',
    query,
    tenantId: input.tenantId,
    reason:
      intent === 'business_write'
        ? 'rag_assist_while_entity_clarify'
        : 'tenant_authorized_rag',
  };
}

/** Merge follow-up wording into the first ack without dropping clarify text. */
export function stitchAckWithFollowUp(
  ackText: string,
  followUp: ImFollowUpAccess,
): string {
  if (followUp.kind === 'system_query' && followUp.status === 'ready') {
    return followUp.previewText ?? ackText;
  }
  if (followUp.kind === 'rag_query' && followUp.status === 'planned') {
    if (ackText.includes('知识')) return ackText;
    return `${ackText} 已安排企业内部知识检索。`;
  }
  if (followUp.kind === 'system_query' && followUp.status === 'needs_entity') {
    if (ackText.includes('系统查询')) return ackText;
    return `${ackText} 系统查询将在实体确认后执行。`;
  }
  return ackText;
}
