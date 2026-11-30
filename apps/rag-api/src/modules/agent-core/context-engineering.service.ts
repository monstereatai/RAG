import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { buildContextPolicyMessage } from '../../rag/prompts/context-policy';
import { sanitizeUntrustedContext } from '../../rag/prompts/prompt-injection.guard';

export interface ContextScope {
  tenantId: string;
  userId: string;
  groupId?: string;
  projectId?: string;
  threadId: string;
  runId: string;
}

export interface ScopedToolDescriptor {
  name: string;
  description?: string;
  authorized: boolean;
  tenantId?: string;
  projectId?: string;
}

export interface ScopedMemoryEntry {
  id: string;
  content: string;
  tenantId: string;
  userId?: string;
  projectId?: string;
  groupId?: string;
  score?: number;
}

export interface ScopedEvidenceItem {
  id: string;
  sourceId: string;
  documentId?: string;
  chunkId?: string;
  version?: string | number;
  title?: string;
  content: string;
  tenantId: string;
  projectId?: string;
  authorized: boolean;
}

export interface ContextTurn {
  role: 'human' | 'ai' | 'system';
  content: string;
}

export interface ContextBudgetConfig {
  totalTokens: number;
  systemRatio?: number;
  historyRatio?: number;
  retrievalRatio?: number;
  outputRatio?: number;
}

export interface ContextAssemblyInput {
  scope: ContextScope;
  model: string;
  systemInstructions?: string[];
  tools?: ScopedToolDescriptor[];
  memories?: ScopedMemoryEntry[];
  evidence?: ScopedEvidenceItem[];
  history?: ContextTurn[];
  budget?: ContextBudgetConfig;
}

export interface ContextBudgetAllocation {
  totalTokens: number;
  systemBudget: number;
  historyBudget: number;
  retrievalBudget: number;
  outputBudget: number;
  usedSystemTokens: number;
  usedHistoryTokens: number;
  usedRetrievalTokens: number;
}

export interface TruncationRecord {
  section: 'system' | 'history' | 'memory' | 'evidence';
  reason: string;
  droppedCount: number;
  droppedTokens: number;
}

export interface EvidenceProvenanceItem {
  id: string;
  sourceId: string;
  documentId?: string;
  chunkId?: string;
  version?: string | number;
  title?: string;
}

export interface AssembledContextEnvelope {
  scope: ContextScope;
  contextVersion: string;
  model: string;
  systemMessages: string[];
  authorizedTools: string[];
  rejectedTools: Array<{ name: string; reason: string }>;
  retainedMemories: ScopedMemoryEntry[];
  rejectedMemories: Array<{ id: string; reason: string }>;
  historySummary?: string;
  recentHistory: ContextTurn[];
  compressedTurnsCount: number;
  retainedEvidence: ScopedEvidenceItem[];
  rejectedEvidence: Array<{ id: string; reason: string }>;
  evidenceProvenance: EvidenceProvenanceItem[];
  budgetAllocation: ContextBudgetAllocation;
  truncatedSections: TruncationRecord[];
}

@Injectable()
export class ContextEngineeringService {
  assemble(input: ContextAssemblyInput): AssembledContextEnvelope {
    const scope = this.normalizeScope(input.scope);
    const totalTokens = Math.max(512, input.budget?.totalTokens ?? 8192);
    const systemRatio = input.budget?.systemRatio ?? 0.25;
    const historyRatio = input.budget?.historyRatio ?? 0.3;
    const retrievalRatio = input.budget?.retrievalRatio ?? 0.3;
    const systemBudget = Math.max(128, Math.floor(totalTokens * systemRatio));
    const historyBudget = Math.max(128, Math.floor(totalTokens * historyRatio));
    const retrievalBudget = Math.max(
      128,
      Math.floor(totalTokens * retrievalRatio),
    );
    const outputBudget = Math.max(
      128,
      totalTokens - systemBudget - historyBudget - retrievalBudget,
    );

    const truncatedSections: TruncationRecord[] = [];

    // 1. System messages (always start with context policy)
    const rawSystem = [
      buildContextPolicyMessage(),
      ...(input.systemInstructions ?? []).map((item) => item.trim()),
    ].filter(Boolean);
    const {
      retained: systemMessages,
      usedTokens: usedSystemTokens,
      droppedCount: droppedSystemCount,
      droppedTokens: droppedSystemTokens,
    } = this.fitStringsToBudget(rawSystem, systemBudget, 1);
    if (droppedSystemCount > 0) {
      truncatedSections.push({
        section: 'system',
        reason: 'system_budget_exceeded',
        droppedCount: droppedSystemCount,
        droppedTokens: droppedSystemTokens,
      });
    }

    // 2. Tools filtered by scope + authorization
    const authorizedTools: string[] = [];
    const rejectedTools: Array<{ name: string; reason: string }> = [];
    for (const tool of input.tools ?? []) {
      const reason = this.scopeMismatchReason(
        scope,
        tool.tenantId,
        tool.projectId,
      );
      if (!tool.authorized) {
        rejectedTools.push({ name: tool.name, reason: 'tool_not_authorized' });
      } else if (reason) {
        rejectedTools.push({ name: tool.name, reason });
      } else {
        authorizedTools.push(tool.name);
      }
    }

    // 3. History compression within historyBudget
    const {
      recentHistory,
      historySummary,
      compressedTurnsCount,
      usedTokens: usedHistoryTokens,
      droppedTokens: droppedHistoryTokens,
    } = this.compressHistory(input.history ?? [], historyBudget);
    if (compressedTurnsCount > 0) {
      truncatedSections.push({
        section: 'history',
        reason: 'history_compressed_to_budget',
        droppedCount: compressedTurnsCount,
        droppedTokens: droppedHistoryTokens,
      });
    }

    // 4. Scoped memory & authorized evidence within retrievalBudget
    const scopedMemories: ScopedMemoryEntry[] = [];
    const rejectedMemories: Array<{ id: string; reason: string }> = [];
    for (const memory of input.memories ?? []) {
      if (memory.userId && memory.userId !== scope.userId) {
        rejectedMemories.push({ id: memory.id, reason: 'cross_user_memory' });
        continue;
      }
      if (memory.groupId && memory.groupId !== scope.groupId) {
        rejectedMemories.push({ id: memory.id, reason: 'cross_group_memory' });
        continue;
      }
      const mismatch = this.scopeMismatchReason(
        scope,
        memory.tenantId,
        memory.projectId,
      );
      if (mismatch) {
        rejectedMemories.push({ id: memory.id, reason: mismatch });
        continue;
      }
      scopedMemories.push({
        ...memory,
        content: sanitizeUntrustedContext(memory.content),
      });
    }

    const scopedEvidence: ScopedEvidenceItem[] = [];
    const rejectedEvidence: Array<{ id: string; reason: string }> = [];
    for (const item of input.evidence ?? []) {
      if (!item.authorized) {
        rejectedEvidence.push({
          id: item.id,
          reason: 'evidence_not_authorized',
        });
        continue;
      }
      const mismatch = this.scopeMismatchReason(
        scope,
        item.tenantId,
        item.projectId,
      );
      if (mismatch) {
        rejectedEvidence.push({ id: item.id, reason: mismatch });
        continue;
      }
      scopedEvidence.push({
        ...item,
        content: sanitizeUntrustedContext(item.content),
      });
    }

    let remainingRetrieval = retrievalBudget;
    const retainedEvidence: ScopedEvidenceItem[] = [];
    let droppedEvidenceCount = 0;
    let droppedEvidenceTokens = 0;
    // Evidence has higher priority than memories per ContextPolicy
    for (const item of scopedEvidence) {
      const tokens = this.estimateTokens(item.content);
      if (tokens <= remainingRetrieval) {
        retainedEvidence.push(item);
        remainingRetrieval -= tokens;
      } else if (retainedEvidence.length === 0 && remainingRetrieval >= 32) {
        const clipped = this.clipToTokens(item.content, remainingRetrieval);
        retainedEvidence.push({ ...item, content: clipped });
        droppedEvidenceTokens += Math.max(
          0,
          tokens - this.estimateTokens(clipped),
        );
        remainingRetrieval = 0;
      } else {
        droppedEvidenceCount += 1;
        droppedEvidenceTokens += tokens;
      }
    }
    if (droppedEvidenceCount > 0 || droppedEvidenceTokens > 0) {
      truncatedSections.push({
        section: 'evidence',
        reason: 'retrieval_budget_exceeded',
        droppedCount: droppedEvidenceCount,
        droppedTokens: droppedEvidenceTokens,
      });
    }

    const retainedMemories: ScopedMemoryEntry[] = [];
    let droppedMemoryCount = 0;
    let droppedMemoryTokens = 0;
    for (const memory of scopedMemories) {
      const tokens = this.estimateTokens(memory.content);
      if (tokens <= remainingRetrieval) {
        retainedMemories.push(memory);
        remainingRetrieval -= tokens;
      } else {
        droppedMemoryCount += 1;
        droppedMemoryTokens += tokens;
      }
    }
    if (droppedMemoryCount > 0) {
      truncatedSections.push({
        section: 'memory',
        reason: 'retrieval_budget_exceeded',
        droppedCount: droppedMemoryCount,
        droppedTokens: droppedMemoryTokens,
      });
    }

    const usedRetrievalTokens = retrievalBudget - remainingRetrieval;
    const evidenceProvenance: EvidenceProvenanceItem[] = retainedEvidence.map(
      (item) => ({
        id: item.id,
        sourceId: item.sourceId,
        ...(item.documentId ? { documentId: item.documentId } : {}),
        ...(item.chunkId ? { chunkId: item.chunkId } : {}),
        ...(item.version !== undefined ? { version: item.version } : {}),
        ...(item.title ? { title: item.title } : {}),
      }),
    );

    const contextVersion = `ctx_${createHash('sha256')
      .update(
        JSON.stringify({
          scope,
          model: input.model,
          systemCount: systemMessages.length,
          tools: authorizedTools,
          evidenceIds: evidenceProvenance.map((e) => [e.id, e.version ?? null]),
          memoryIds: retainedMemories.map((m) => m.id),
          compressedTurnsCount,
        }),
      )
      .digest('hex')
      .slice(0, 16)}`;

    return {
      scope,
      contextVersion,
      model: input.model,
      systemMessages,
      authorizedTools,
      rejectedTools,
      retainedMemories,
      rejectedMemories,
      ...(historySummary ? { historySummary } : {}),
      recentHistory,
      compressedTurnsCount,
      retainedEvidence,
      rejectedEvidence,
      evidenceProvenance,
      budgetAllocation: {
        totalTokens,
        systemBudget,
        historyBudget,
        retrievalBudget,
        outputBudget,
        usedSystemTokens,
        usedHistoryTokens,
        usedRetrievalTokens,
      },
      truncatedSections,
    };
  }

  estimateTokens(text: string): number {
    if (!text) return 0;
    return Math.max(1, Math.ceil(text.length / 3));
  }

  private normalizeScope(scope: ContextScope): ContextScope {
    const tenantId = scope.tenantId?.trim() || 'legacy';
    const userId = scope.userId?.trim() || 'anonymous';
    const threadId = scope.threadId?.trim() || 'default-thread';
    const runId = scope.runId?.trim() || 'default-run';
    return {
      tenantId,
      userId,
      threadId,
      runId,
      ...(scope.groupId?.trim() ? { groupId: scope.groupId.trim() } : {}),
      ...(scope.projectId?.trim() ? { projectId: scope.projectId.trim() } : {}),
    };
  }

  private scopeMismatchReason(
    scope: ContextScope,
    targetTenantId?: string,
    targetProjectId?: string,
  ): string | null {
    if (targetTenantId && targetTenantId.trim() !== scope.tenantId) {
      return 'cross_tenant_blocked';
    }
    if (targetProjectId && targetProjectId.trim() !== scope.projectId) {
      return 'cross_project_blocked';
    }
    return null;
  }

  private fitStringsToBudget(
    items: string[],
    budget: number,
    requiredCount = 0,
  ): {
    retained: string[];
    usedTokens: number;
    droppedCount: number;
    droppedTokens: number;
  } {
    const retained: string[] = [];
    let usedTokens = 0;
    let droppedCount = 0;
    let droppedTokens = 0;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const tokens = this.estimateTokens(item);
      if (usedTokens + tokens <= budget || i < requiredCount) {
        const clipped =
          usedTokens + tokens <= budget
            ? item
            : this.clipToTokens(item, Math.max(16, budget - usedTokens));
        retained.push(clipped);
        usedTokens += this.estimateTokens(clipped);
      } else {
        droppedCount += 1;
        droppedTokens += tokens;
      }
    }
    return { retained, usedTokens, droppedCount, droppedTokens };
  }

  private compressHistory(
    history: ContextTurn[],
    historyBudget: number,
  ): {
    recentHistory: ContextTurn[];
    historySummary?: string;
    compressedTurnsCount: number;
    usedTokens: number;
    droppedTokens: number;
  } {
    if (history.length === 0) {
      return {
        recentHistory: [],
        compressedTurnsCount: 0,
        usedTokens: 0,
        droppedTokens: 0,
      };
    }

    const summaryReserve = Math.min(120, Math.floor(historyBudget * 0.35));
    const recentReverse: ContextTurn[] = [];
    let recentTokens = 0;
    let splitIndex = history.length;

    for (let i = history.length - 1; i >= 0; i -= 1) {
      const turn = history[i];
      const tokens = this.estimateTokens(turn.content);
      const limit =
        i === history.length - 1
          ? historyBudget
          : Math.max(0, historyBudget - summaryReserve);
      if (recentTokens + tokens <= limit) {
        recentReverse.push(turn);
        recentTokens += tokens;
        splitIndex = i;
      } else {
        break;
      }
    }

    const recentHistory = recentReverse.reverse();
    if (splitIndex === 0) {
      return {
        recentHistory,
        compressedTurnsCount: 0,
        usedTokens: recentTokens,
        droppedTokens: 0,
      };
    }

    const olderTurns = history.slice(0, splitIndex);
    const rawDroppedTokens = olderTurns.reduce(
      (sum, turn) => sum + this.estimateTokens(turn.content),
      0,
    );
    const summaryText = this.clipToTokens(
      `[历史摘要：压缩 ${olderTurns.length} 轮] ` +
        olderTurns
          .map(
            (turn) =>
              `${turn.role}: ${turn.content.replace(/\s+/g, ' ').slice(0, 60)}`,
          )
          .join(' | '),
      Math.max(24, historyBudget - recentTokens),
    );
    const summaryTokens = this.estimateTokens(summaryText);
    return {
      recentHistory,
      historySummary: summaryText,
      compressedTurnsCount: olderTurns.length,
      usedTokens: recentTokens + summaryTokens,
      droppedTokens: Math.max(0, rawDroppedTokens - summaryTokens),
    };
  }

  private clipToTokens(text: string, tokenLimit: number): string {
    const maxChars = Math.max(12, tokenLimit * 3);
    if (text.length <= maxChars) return text;
    return `${text.slice(0, Math.max(4, maxChars - 3))}...`;
  }
}
