/**
 * E14 — group message UX semantics (fold / edit / recall) without auto side-effect rollback.
 */

export interface GroupMessageRecord {
  messageId: string;
  groupId: string;
  senderId: string;
  text: string;
  createdAt: string;
  replyToMessageId?: string;
  pinned?: boolean;
  editedAt?: string;
  recalledAt?: string;
  sideEffectReceiptIds?: string[];
}

export function shouldCollapseLongMessage(
  text: string,
  threshold = 480,
): boolean {
  return text.length > threshold;
}

export function previewLongMessage(text: string, threshold = 480): string {
  if (!shouldCollapseLongMessage(text, threshold)) return text;
  return `${text.slice(0, threshold)}…`;
}

export function applyMessageEdit(input: {
  message: GroupMessageRecord;
  actorUserId: string;
  nextText: string;
  now?: string;
}): { message: GroupMessageRecord; audit: { action: 'edit'; messageId: string; actorUserId: string; at: string } } {
  if (input.message.recalledAt) {
    throw new Error('recalled_message_immutable');
  }
  if (input.actorUserId !== input.message.senderId) {
    throw new Error('edit_forbidden');
  }
  const at = input.now ?? new Date().toISOString();
  return {
    message: {
      ...input.message,
      text: input.nextText.trim(),
      editedAt: at,
    },
    audit: {
      action: 'edit',
      messageId: input.message.messageId,
      actorUserId: input.actorUserId,
      at,
    },
  };
}

export function applyMessageRecall(input: {
  message: GroupMessageRecord;
  actorUserId: string;
  now?: string;
}): {
  message: GroupMessageRecord;
  audit: { action: 'recall'; messageId: string; actorUserId: string; at: string };
  /** Side effects stay; callers must open an independent correction path. */
  correctionRequired: boolean;
  correctionEntry: string;
} {
  if (input.actorUserId !== input.message.senderId) {
    throw new Error('recall_forbidden');
  }
  const at = input.now ?? new Date().toISOString();
  const hasSideEffects = (input.message.sideEffectReceiptIds ?? []).length > 0;
  return {
    message: {
      ...input.message,
      text: '',
      recalledAt: at,
    },
    audit: {
      action: 'recall',
      messageId: input.message.messageId,
      actorUserId: input.actorUserId,
      at,
    },
    correctionRequired: hasSideEffects,
    correctionEntry: hasSideEffects
      ? `/agent-ops/collaboration?groupId=${encodeURIComponent(input.message.groupId)}&correctMessageId=${encodeURIComponent(input.message.messageId)}`
      : '',
  };
}

export { groupMessagePrefCapability } from './group-message-prefs.service';
