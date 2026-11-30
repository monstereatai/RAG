/**
 * E06.02–E06.05 — resolve authorized project/entity candidates; pause on ambiguity;
 * freeze the chosen target onto an operation draft (no silent replace).
 */
export interface ProjectEntityCandidate {
  projectId: string;
  projectName: string;
  entityType: 'shop' | 'data_source' | 'service';
  entityId: string;
  entityName: string;
}

export type ProjectEntityResolveResult =
  | {
      status: 'resolved';
      target: ProjectEntityCandidate;
    }
  | {
      status: 'needs_clarification';
      options: ProjectEntityCandidate[];
      reason: string;
    }
  | {
      status: 'empty';
      reason: string;
    };

export interface OperationDraftBinding {
  draftId: string;
  projectId: string;
  entityType: ProjectEntityCandidate['entityType'];
  entityId: string;
  sourceMessageId?: string;
  frozenAt: string;
}

export function resolveProjectEntityCandidates(input: {
  candidates: ProjectEntityCandidate[];
  query?: string;
  preferredProjectId?: string;
}): ProjectEntityResolveResult {
  let list = input.candidates;
  const q = input.query?.trim().toLowerCase();
  if (q) {
    const tokens = q
      .split(/[\s,，。；;、]+/)
      .map((token) => token.trim())
      .filter((token) => token.length >= 2);
    list = list.filter((item) => {
      const hay = `${item.projectName} ${item.entityName} ${item.entityId}`.toLowerCase();
      if (hay.includes(q) || q.includes(item.entityName.toLowerCase())) {
        return true;
      }
      return tokens.some(
        (token) =>
          hay.includes(token) ||
          item.entityName.toLowerCase().includes(token) ||
          item.entityId.toLowerCase() === token,
      );
    });
  }
  if (input.preferredProjectId) {
    const preferred = list.filter(
      (item) => item.projectId === input.preferredProjectId,
    );
    if (preferred.length > 0) list = preferred;
  }
  if (list.length === 0) {
    return { status: 'empty', reason: 'no_authorized_entity' };
  }
  if (list.length === 1) {
    return { status: 'resolved', target: list[0] };
  }
  // Same display name across projects/shops → force clarify.
  return {
    status: 'needs_clarification',
    options: list,
    reason: 'ambiguous_project_or_entity',
  };
}

export function freezeOperationDraft(input: {
  draftId: string;
  target: ProjectEntityCandidate;
  sourceMessageId?: string;
}): OperationDraftBinding {
  return {
    draftId: input.draftId,
    projectId: input.target.projectId,
    entityType: input.target.entityType,
    entityId: input.target.entityId,
    sourceMessageId: input.sourceMessageId,
    frozenAt: new Date().toISOString(),
  };
}

export function assertDraftTargetUnchanged(
  draft: OperationDraftBinding,
  next: Pick<OperationDraftBinding, 'projectId' | 'entityId' | 'entityType'>,
): void {
  if (
    draft.projectId !== next.projectId ||
    draft.entityId !== next.entityId ||
    draft.entityType !== next.entityType
  ) {
    throw new Error(
      'operation draft target is frozen; refuse silent project/entity replace',
    );
  }
}
