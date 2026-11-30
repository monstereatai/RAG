import { decideGroupAudience, type GroupAudienceMember } from './group-audience';

/**
 * E08.03 — recompute audience before posting an agent/group reply.
 */
export interface GroupReplyPlan {
  delivery: ReturnType<typeof decideGroupAudience>['delivery'];
  groupBody: string;
  privateBodies: Array<{ userId: string; body: string }>;
  redactedUserIds: string[];
}

export function planGroupReply(input: {
  members: GroupAudienceMember[];
  fullBody: string;
  preferPrivateWhenSparse?: boolean;
}): GroupReplyPlan {
  const decision = decideGroupAudience({
    members: input.members,
    body: input.fullBody,
    preferPrivateWhenSparse: input.preferPrivateWhenSparse,
  });

  if (decision.delivery === 'broadcast') {
    return {
      delivery: 'broadcast',
      groupBody: input.fullBody,
      privateBodies: [],
      redactedUserIds: [],
    };
  }

  if (decision.delivery === 'private_dm') {
    return {
      delivery: 'private_dm',
      groupBody: decision.redactedBody,
      privateBodies: decision.visibleUserIds.map((userId) => ({
        userId,
        body: input.fullBody,
      })),
      redactedUserIds: decision.redactedUserIds,
    };
  }

  return {
    delivery: 'filtered',
    groupBody: decision.redactedBody,
    privateBodies: decision.visibleUserIds.map((userId) => ({
      userId,
      body: input.fullBody,
    })),
    redactedUserIds: decision.redactedUserIds,
  };
}

/** E08.04 — controlled link must re-check viewer before revealing full payload. */
export function authorizeControlledLink(input: {
  viewerUserId: string;
  allowedUserIds: string[];
}): { allowed: boolean; reason?: string } {
  if (!input.allowedUserIds.includes(input.viewerUserId)) {
    return { allowed: false, reason: 'controlled_link_denied' };
  }
  return { allowed: true };
}
