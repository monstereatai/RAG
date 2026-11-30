import {
  applyMessageEdit,
  applyMessageRecall,
  groupMessagePrefCapability,
  previewLongMessage,
  shouldCollapseLongMessage,
} from './group-message-experience';

describe('group-message-experience (E14)', () => {
  const base = {
    messageId: 'm1',
    groupId: 'g1',
    senderId: 'u1',
    text: 'x'.repeat(500),
    createdAt: '2026-11-30T00:00:00.000Z',
  };

  it('folds long messages and edits/recalls with audit', () => {
    expect(shouldCollapseLongMessage(base.text)).toBe(true);
    expect(previewLongMessage(base.text).endsWith('…')).toBe(true);

    const edited = applyMessageEdit({
      message: base,
      actorUserId: 'u1',
      nextText: 'updated',
      now: '2026-11-30T01:00:00.000Z',
    });
    expect(edited.message.text).toBe('updated');
    expect(edited.audit.action).toBe('edit');

    const recalled = applyMessageRecall({
      message: {
        ...edited.message,
        sideEffectReceiptIds: ['rcpt-1'],
      },
      actorUserId: 'u1',
      now: '2026-11-30T02:00:00.000Z',
    });
    expect(recalled.message.recalledAt).toBeTruthy();
    expect(recalled.correctionRequired).toBe(true);
    expect(recalled.correctionEntry).toContain('correctMessageId=');
  });

  it('supports pin/mute/unread via Redis preference store', () => {
    expect(groupMessagePrefCapability('pin')).toMatchObject({
      supported: true,
      store: 'redis',
    });
    expect(groupMessagePrefCapability('unread_cursor').supported).toBe(true);
  });
});
