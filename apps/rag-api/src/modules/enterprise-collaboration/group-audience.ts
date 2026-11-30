import { redactAuditText } from '../../common/security/audit-redaction';

export type GroupAudienceDelivery = 'broadcast' | 'filtered' | 'private_dm';

export interface GroupAudienceMember {
  userId: string;
  /** Whether the member may see the full reply for this resource/project. */
  canViewFull: boolean;
}

export interface GroupAudienceDecision {
  delivery: GroupAudienceDelivery;
  visibleUserIds: string[];
  redactedUserIds: string[];
  /** Body for members who lack full visibility. */
  redactedBody: string;
}

/**
 * O03.04 — compute who can see a group reply; redact or fall back to private DM.
 */
export function decideGroupAudience(input: {
  members: GroupAudienceMember[];
  body: string;
  /** When true and only one viewer remains, prefer private DM over filtered broadcast. */
  preferPrivateWhenSparse?: boolean;
}): GroupAudienceDecision {
  const visible = input.members.filter((member) => member.canViewFull);
  const redacted = input.members.filter((member) => !member.canViewFull);
  const redactedBody = redactAuditText(input.body);

  if (redacted.length === 0) {
    return {
      delivery: 'broadcast',
      visibleUserIds: visible.map((member) => member.userId),
      redactedUserIds: [],
      redactedBody,
    };
  }

  if (
    input.preferPrivateWhenSparse !== false &&
    visible.length <= 1 &&
    redacted.length > 0
  ) {
    return {
      delivery: 'private_dm',
      visibleUserIds: visible.map((member) => member.userId),
      redactedUserIds: redacted.map((member) => member.userId),
      redactedBody,
    };
  }

  return {
    delivery: 'filtered',
    visibleUserIds: visible.map((member) => member.userId),
    redactedUserIds: redacted.map((member) => member.userId),
    redactedBody,
  };
}
