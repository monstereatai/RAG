import React from 'react';

export interface ConversationDraftScope {
  userId: string | number;
  tenantId?: string;
}

export const MAX_CONVERSATION_DRAFT_LENGTH = 2_000;

export function useConversationDraft(scope?: ConversationDraftScope) {
  const scopeKey = scope
    ? JSON.stringify([scope.tenantId ?? null, String(scope.userId)])
    : undefined;
  const thread = React.useRef<string | undefined>(undefined);
  const drafts = React.useRef(new Map<string | undefined, string>());
  const storageKey = (threadId?: string) =>
    `rag:qa-draft:v1:${scopeKey}:${JSON.stringify(threadId ?? null)}`;

  function read(threadId?: string) {
    if (drafts.current.has(threadId)) return drafts.current.get(threadId) ?? '';
    if (!scopeKey) return '';
    try {
      return (localStorage.getItem(storageKey(threadId)) ?? '')
        .slice(0, MAX_CONVERSATION_DRAFT_LENGTH);
    } catch {
      return '';
    }
  }

  function write(threadId: string | undefined, value: string) {
    drafts.current.set(threadId, value);
    if (!scopeKey) return;
    try {
      if (value) localStorage.setItem(storageKey(threadId), value);
      else localStorage.removeItem(storageKey(threadId));
    } catch {
      // Keep the current session usable when browser storage is unavailable.
    }
  }

  const [input, setInputState] = React.useState(() => read());
  const inputRef = React.useRef(input);
  const display = (value: string) => {
    inputRef.current = value;
    setInputState(value);
  };
  const setInput = (value: string) => {
    const draft = value.slice(0, MAX_CONVERSATION_DRAFT_LENGTH);
    write(thread.current, draft);
    display(draft);
  };
  const switchDraft = (threadId?: string) => {
    thread.current = threadId;
    display(read(threadId));
  };
  const adoptThread = (threadId: string) => {
    if (thread.current === threadId) return;
    const previousThread = thread.current;
    const value = inputRef.current;
    thread.current = threadId;
    write(threadId, value);
    write(previousThread, '');
  };
  const removeDraft = (threadId: string) => {
    write(threadId, '');
    if (thread.current === threadId) display('');
  };
  const clearSentInput = (sentInput: string) => {
    if (inputRef.current === sentInput) setInput('');
  };

  return { input, setInput, switchDraft, adoptThread, removeDraft, clearSentInput, scopeKey };
}
