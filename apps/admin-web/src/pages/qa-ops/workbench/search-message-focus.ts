/** Resolve DOM message id for Cmd/Ctrl+K historical hits (B18). */

export interface MessageFocusTarget {
  id: string;
  role: 'user' | 'assistant';
}

export interface HistoricalMessageFocusRequest {
  threadId: string;
  /** Prefer stable DB ids when available. */
  messageId?: string;
  messageIndex?: number;
  role?: 'human' | 'ai' | 'user' | 'assistant';
}

export function mapSearchRoleToChatRole(
  role: HistoricalMessageFocusRequest['role'],
): 'user' | 'assistant' | undefined {
  if (role === 'human' || role === 'user') return 'user';
  if (role === 'ai' || role === 'assistant') return 'assistant';
  return undefined;
}

export function resolveMessageFocusId(
  messages: MessageFocusTarget[],
  request: Pick<
    HistoricalMessageFocusRequest,
    'messageId' | 'messageIndex' | 'role'
  >,
): string | undefined {
  const direct = request.messageId?.trim();
  if (direct && messages.some((message) => message.id === direct)) {
    return direct;
  }

  const expectedRole = mapSearchRoleToChatRole(request.role);
  if (
    typeof request.messageIndex === 'number' &&
    request.messageIndex >= 0 &&
    request.messageIndex < messages.length
  ) {
    const byIndex = messages[request.messageIndex];
    if (!expectedRole || byIndex.role === expectedRole) {
      return byIndex.id;
    }
  }

  if (expectedRole) {
    const matches = messages.filter((message) => message.role === expectedRole);
    if (
      typeof request.messageIndex === 'number' &&
      request.messageIndex >= 0 &&
      request.messageIndex < matches.length
    ) {
      return matches[request.messageIndex]?.id;
    }
  }

  return undefined;
}
