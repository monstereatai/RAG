import {
  formatUntrustedForPrompt,
  wrapUntrustedContext,
} from '../agent-core/untrusted-context';

/**
 * E07 — build budgeted group-run context from authorized snippets only.
 */
export interface GroupContextSnippet {
  id: string;
  kind: 'current' | 'reply_to' | 'task' | 'project_evidence' | 'history';
  text: string;
  authorized: boolean;
}

export interface GroupRunContext {
  threadHint: string;
  runHint: string;
  systemNotes: string[];
  untrustedBlocks: string[];
  omittedUnauthorized: number;
  omittedByBudget: number;
}

export function buildGroupRunContext(input: {
  messageId: string;
  runId?: string;
  snippets: GroupContextSnippet[];
  maxChars?: number;
  maxItems?: number;
}): GroupRunContext {
  const maxChars = input.maxChars ?? 2_000;
  const maxItems = input.maxItems ?? 8;
  const systemNotes: string[] = [
    '系统指令与不可信群内容已分离；仅使用授权片段。',
  ];
  const untrustedBlocks: string[] = [];
  let omittedUnauthorized = 0;
  let omittedByBudget = 0;
  let used = 0;
  let items = 0;

  for (const snippet of input.snippets) {
    if (!snippet.authorized) {
      omittedUnauthorized += 1;
      continue;
    }
    if (items >= maxItems) {
      omittedByBudget += 1;
      continue;
    }
    const wrapped = wrapUntrustedContext({
      source: 'group_message',
      sourceId: snippet.id,
      content: snippet.text,
    });
    const block = formatUntrustedForPrompt(wrapped);
    if (used + block.length > maxChars) {
      omittedByBudget += 1;
      continue;
    }
    untrustedBlocks.push(block);
    used += block.length;
    items += 1;
  }

  return {
    threadHint: `group-msg:${input.messageId}`,
    runHint: input.runId?.trim() || `run-from:${input.messageId}`,
    systemNotes,
    untrustedBlocks,
    omittedUnauthorized,
    omittedByBudget,
  };
}
