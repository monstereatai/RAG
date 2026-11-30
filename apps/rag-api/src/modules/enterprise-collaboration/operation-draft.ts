import {
  assertDraftTargetUnchanged,
  freezeOperationDraft,
  type OperationDraftBinding,
  type ProjectEntityCandidate,
} from './project-entity-resolve';

/**
 * F03–F05 — structured field extract → multi-turn draft → immutable confirm snapshot.
 */
export type DraftFieldStatus = 'missing' | 'inferred' | 'confirmed';

export interface DraftField {
  key: string;
  value?: string | number | boolean | null;
  status: DraftFieldStatus;
  confidence?: number;
}

export interface OperationDraft {
  draftId: string;
  operation: string;
  actorUserId: string;
  tenantId: string;
  groupId?: string;
  binding?: OperationDraftBinding;
  fields: DraftField[];
  confirmSnapshot?: Record<string, unknown>;
  status: 'collecting' | 'ready' | 'confirmed' | 'cancelled';
  updatedAt: string;
}

export function extractDraftFields(
  text: string,
  schemaKeys: string[],
): DraftField[] {
  const fields: DraftField[] = schemaKeys.map((key) => ({
    key,
    status: 'missing' as const,
  }));
  // Lightweight pattern extractors for MVP text intake.
  const amount = /金额\s*(-?\d+(?:\.\d+)?)/.exec(text);
  const qty = /数量\s*(\d+)/.exec(text);
  const day = /日期\s*(\d{4}-\d{2}-\d{2})/.exec(text);
  const id = /编号\s*(\S{1,64})/.exec(text);
  const apply = (key: string, value: string | number) => {
    const field = fields.find((item) => item.key === key);
    if (!field) return;
    field.value = value;
    field.status = 'inferred';
    field.confidence = 0.8;
  };
  if (amount) apply('amount', Number(amount[1]));
  if (qty) apply('quantity', Number(qty[1]));
  if (day) apply('day', day[1]);
  if (id) apply('recordId', id[1]);
  return fields;
}

export function missingRequiredFields(
  fields: DraftField[],
  required: string[],
): string[] {
  return required.filter((key) => {
    const field = fields.find((item) => item.key === key);
    return !field || field.status === 'missing' || field.value == null;
  });
}

export function bindDraftTarget(
  draft: OperationDraft,
  target: ProjectEntityCandidate,
  sourceMessageId?: string,
): OperationDraft {
  const binding = freezeOperationDraft({
    draftId: draft.draftId,
    target,
    sourceMessageId,
  });
  if (draft.binding) {
    assertDraftTargetUnchanged(draft.binding, binding);
  }
  return {
    ...draft,
    binding,
    updatedAt: new Date().toISOString(),
  };
}

export function buildConfirmSnapshot(draft: OperationDraft): OperationDraft {
  const missing = missingRequiredFields(
    draft.fields,
    draft.fields.map((item) => item.key),
  ).filter((key) =>
    draft.fields.some((item) => item.key === key && item.status === 'missing'),
  );
  // Only require fields still marked missing; inferred values are allowed.
  const stillMissing = draft.fields
    .filter((item) => item.status === 'missing')
    .map((item) => item.key);
  if (stillMissing.length > 0) {
    throw new Error(`draft missing fields: ${stillMissing.join(',')}`);
  }
  if (!draft.binding) {
    throw new Error('draft missing frozen project/entity binding');
  }
  void missing;
  const snapshot = {
    operation: draft.operation,
    projectId: draft.binding.projectId,
    entityType: draft.binding.entityType,
    entityId: draft.binding.entityId,
    fields: Object.fromEntries(
      draft.fields.map((item) => [item.key, item.value ?? null]),
    ),
  };
  return {
    ...draft,
    confirmSnapshot: snapshot,
    status: 'ready',
    updatedAt: new Date().toISOString(),
  };
}

export function confirmDraft(draft: OperationDraft): OperationDraft {
  if (!draft.confirmSnapshot || draft.status !== 'ready') {
    throw new Error('draft is not ready for confirmation');
  }
  return {
    ...draft,
    status: 'confirmed',
    updatedAt: new Date().toISOString(),
  };
}
