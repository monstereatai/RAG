import { createSideEffectReceipt } from '../agent-core/side-effect-receipt';
import { assertRegisteredBusinessTool } from './business-tool-registry';
import type { OperationDraft } from './operation-draft';

/**
 * F05–F07 — preview → controlled write/query against registered business tools.
 */
export interface BusinessWritePreview {
  toolId: string;
  summary: string;
  snapshot: Record<string, unknown>;
  requiresApproval: boolean;
}

export function previewBusinessWrite(
  draft: OperationDraft,
  toolId: string,
): BusinessWritePreview {
  if (draft.status !== 'ready' && draft.status !== 'confirmed') {
    throw new Error('draft must be ready before write preview');
  }
  if (!draft.confirmSnapshot) {
    throw new Error('missing confirm snapshot');
  }
  const tool = assertRegisteredBusinessTool(toolId);
  return {
    toolId: tool.toolId,
    summary: `${tool.toolId} → ${draft.binding?.entityType}:${draft.binding?.entityId}`,
    snapshot: { ...draft.confirmSnapshot },
    requiresApproval: tool.requiresApproval,
  };
}

export function executeControlledWrite(input: {
  draft: OperationDraft;
  toolId: string;
  approved: boolean;
  actorId: string;
}) {
  const preview = previewBusinessWrite(input.draft, input.toolId);
  const tool = assertRegisteredBusinessTool(input.toolId);
  if (tool.permission === 'write' && tool.requiresApproval && !input.approved) {
    throw new Error('write requires approval');
  }
  if (input.draft.status !== 'confirmed') {
    throw new Error('confirm draft before write');
  }
  return createSideEffectReceipt({
    receiptId: `rcpt_${input.draft.draftId}`,
    operation: tool.toolId,
    idempotencyKey: `${input.draft.draftId}:${tool.toolId}`,
    status: 'confirmed',
    actor: input.actorId,
    resourceId: String(preview.snapshot.entityId ?? ''),
  });
}

export function executeControlledQuery(input: {
  toolId: string;
  projectId: string;
  filters: Record<string, unknown>;
  actorId: string;
}) {
  const tool = assertRegisteredBusinessTool(input.toolId);
  if (tool.permission === 'write') {
    throw new Error('query tool required');
  }
  return {
    toolId: tool.toolId,
    projectId: input.projectId,
    filters: { ...input.filters },
    rows: [] as Array<Record<string, unknown>>,
    receipt: createSideEffectReceipt({
      receiptId: `qry_${Date.now().toString(36)}`,
      operation: tool.toolId,
      status: 'confirmed',
      actor: input.actorId,
      resourceId: input.projectId,
    }),
  };
}
