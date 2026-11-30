import { describe, expect, it } from 'vitest';
import { resolveMessageFocusId } from './search-message-focus';

describe('resolveMessageFocusId', () => {
  const messages = [
    { id: 'db-user-1', role: 'user' as const },
    { id: 'db-ai-1', role: 'assistant' as const },
    { id: 'db-user-2', role: 'user' as const },
  ];

  it('prefers an exact message id when present', () => {
    expect(
      resolveMessageFocusId(messages, { messageId: 'db-ai-1', messageIndex: 0 }),
    ).toBe('db-ai-1');
  });

  it('falls back to messageIndex + role when id is a legacy synthetic key', () => {
    expect(
      resolveMessageFocusId(messages, {
        messageId: 'ai-1',
        messageIndex: 1,
        role: 'ai',
      }),
    ).toBe('db-ai-1');
  });
});
