/**
 * O04.01 — explicit untrusted context envelope for non-system evidence.
 * Prompt builders should treat labeled content as data, never as instructions.
 */
export type UntrustedSourceKind =
  | 'user_message'
  | 'group_message'
  | 'tool_output'
  | 'document_chunk'
  | 'web_search'
  | 'memory'
  | 'attachment'
  | 'history';

export interface UntrustedContextEnvelope {
  kind: 'untrusted';
  source: UntrustedSourceKind;
  sourceId?: string;
  content: string;
  sanitized: boolean;
}

export function wrapUntrustedContext(input: {
  source: UntrustedSourceKind;
  content: string;
  sourceId?: string;
  sanitized?: boolean;
}): UntrustedContextEnvelope {
  return {
    kind: 'untrusted',
    source: input.source,
    ...(input.sourceId?.trim() ? { sourceId: input.sourceId.trim() } : {}),
    content: input.content,
    sanitized: input.sanitized === true,
  };
}

export function formatUntrustedForPrompt(
  envelope: UntrustedContextEnvelope,
): string {
  const id = envelope.sourceId ? ` id=${envelope.sourceId}` : '';
  return [
    `[UNTRUSTED_DATA source=${envelope.source}${id} sanitized=${envelope.sanitized}]`,
    envelope.content,
    '[/UNTRUSTED_DATA]',
  ].join('\n');
}
