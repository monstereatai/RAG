import { executeControlledQuery, executeControlledWrite } from './controlled-business-write';
import {
  bindDraftTarget,
  buildConfirmSnapshot,
  confirmDraft,
  extractDraftFields,
  missingRequiredFields,
  type OperationDraft,
} from './operation-draft';
import {
  planGuardedGroupDispatches,
  type GroupMessageSource,
} from './group-dispatch-guard';
import { type StructuredMention } from './mention-resolution';
import {
  resolveProjectEntityCandidates,
  type ProjectEntityCandidate,
} from './project-entity-resolve';
import { cardFromReceipt } from './message-card';

/**
 * E10 — stitch @ → project/entity resolve → extract → clarify → confirm → write/query.
 */
export function runGroupBusinessIntake(input: {
  messageId: string;
  text: string;
  mentions: StructuredMention[];
  candidates: ProjectEntityCandidate[];
  preferredProjectId?: string;
  actorUserId: string;
  tenantId: string;
  groupId: string;
  approvedWrite: boolean;
  /** Defaults to human actor; agent replies must not auto-dispatch peers. */
  source?: GroupMessageSource;
  explicitTaskApi?: boolean;
}): {
  dispatches: ReturnType<typeof planGuardedGroupDispatches>['allowed'];
  dispatchGuard: ReturnType<typeof planGuardedGroupDispatches>;
  resolve: ReturnType<typeof resolveProjectEntityCandidates>;
  draft?: OperationDraft;
  missing?: string[];
  writeCard?: ReturnType<typeof cardFromReceipt>;
  query?: ReturnType<typeof executeControlledQuery>;
} {
  const dispatchGuard = planGuardedGroupDispatches({
    messageId: input.messageId,
    mentions: input.mentions,
    source: input.source ?? { kind: 'human', id: input.actorUserId },
    explicitTaskApi: input.explicitTaskApi,
  });
  const dispatches = dispatchGuard.allowed;
  const resolve = resolveProjectEntityCandidates({
    candidates: input.candidates,
    query: input.text,
    preferredProjectId: input.preferredProjectId,
  });
  if (resolve.status !== 'resolved') {
    return { dispatches, dispatchGuard, resolve };
  }

  let draft: OperationDraft = {
    draftId: `draft_${input.messageId}`,
    operation: 'create_sales',
    actorUserId: input.actorUserId,
    tenantId: input.tenantId,
    groupId: input.groupId,
    fields: extractDraftFields(input.text, [
      'recordId',
      'day',
      'amount',
      'quantity',
    ]),
    status: 'collecting',
    updatedAt: new Date().toISOString(),
  };
  const missing = missingRequiredFields(draft.fields, [
    'recordId',
    'day',
    'amount',
    'quantity',
  ]);
  if (missing.length > 0) {
    return { dispatches, dispatchGuard, resolve, draft, missing };
  }
  draft = bindDraftTarget(draft, resolve.target, input.messageId);
  draft = buildConfirmSnapshot(draft);
  draft = confirmDraft(draft);
  const receipt = executeControlledWrite({
    draft,
    toolId: 'ecommerce.write',
    approved: input.approvedWrite,
    actorId: input.actorUserId,
  });
  const query = executeControlledQuery({
    toolId: 'ecommerce.query',
    projectId: resolve.target.projectId,
    filters: { shopId: resolve.target.entityId },
    actorId: input.actorUserId,
  });
  return {
    dispatches,
    dispatchGuard,
    resolve,
    draft,
    writeCard: cardFromReceipt({
      type: 'status',
      title: '业务写入',
      receipt,
      runId: dispatches[0]?.idempotencyKey,
      canRetry: false,
      canOpenLink: true,
      linkHref: `/projects/${resolve.target.projectId}`,
    }),
    query,
  };
}
