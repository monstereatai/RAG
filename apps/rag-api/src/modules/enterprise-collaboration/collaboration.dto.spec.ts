import {
  parseCollaborationInput,
  sendGroupMessage,
  updateResource,
} from './collaboration.dto';

describe('collaboration dto (E01/E03)', () => {
  it('accepts group settings updates', () => {
    expect(
      parseCollaborationInput(updateResource, {
        settings: { orgLabel: '华东', allowAgentInvite: true },
      }),
    ).toEqual({
      settings: { orgLabel: '华东', allowAgentInvite: true },
    });
  });

  it('accepts attachmentRefs on send envelope', () => {
    const parsed = parseCollaborationInput(sendGroupMessage, {
      content: 'hello',
      idempotencyKey: 'k1',
      attachmentRefs: ['att-1'],
    });
    expect(parsed.attachmentRefs).toEqual(['att-1']);
    expect(parsed.mentions).toEqual([]);
  });
});
