import {
  parseCollaborationInput,
  messageSequence,
  sendGroupMessage,
  updateResource,
  workspaceId,
  workspaceLinksPage,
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

  it('accepts structured Agent mentions while retaining legacy human mentions', () => {
    const parsed = parseCollaborationInput(sendGroupMessage, {
      content: '请@电商处理，同时通知@employee',
      idempotencyKey: 'structured-mentions',
      mentions: [
        {
          kind: 'agent',
          agentId: 'ecommerce-operator',
          label: '电商',
          start: 1,
          end: 4,
        },
        { userId: 'employee', start: 11, end: 20 },
      ],
    });
    expect(parsed.mentions).toEqual([
      {
        kind: 'agent',
        agentId: 'ecommerce-operator',
        label: '电商',
        start: 1,
        end: 4,
      },
      { userId: 'employee', start: 11, end: 20 },
    ]);
  });

  it('rejects Agent mentions whose visible label does not match the content span', () => {
    expect(
      sendGroupMessage.safeParse({
        content: '请@电商处理',
        idempotencyKey: 'forged-agent-label',
        mentions: [
          {
            kind: 'agent',
            agentId: 'ecommerce-operator',
            label: '运维',
            start: 1,
            end: 4,
          },
        ],
      }).success,
    ).toBe(false);
  });

  it('accepts only bounded numeric message sequences for read cursors', () => {
    expect(messageSequence.safeParse('0').success).toBe(true);
    expect(messageSequence.safeParse('9223372036854775807').success).toBe(true);
    expect(messageSequence.safeParse('message-1').success).toBe(false);
    expect(messageSequence.safeParse('9223372036854775808').success).toBe(
      false,
    );
    expect(messageSequence.safeParse('-1').success).toBe(false);
  });

  it('accepts DSH Workspace UUIDs and rejects local filesystem paths', () => {
    expect(
      workspaceId.safeParse('11111111-1111-4111-8111-111111111111').success,
    ).toBe(true);
    expect(workspaceId.safeParse('/Users/private/company-repo').success).toBe(
      false,
    );
  });

  it('supports an optional project filter for Workspace links', () => {
    expect(
      parseCollaborationInput(workspaceLinksPage, {
        projectId: 'project-a',
        limit: '10',
      }),
    ).toEqual({ projectId: 'project-a', limit: 10 });
    expect(
      workspaceLinksPage.safeParse({ projectId: ' ', limit: '10' }).success,
    ).toBe(false);
  });
});
