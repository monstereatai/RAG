import type { DirectoryEntry } from './enterprise-agent.types';

export interface StructuredMention {
  kind: 'human' | 'agent';
  id: string;
  start: number;
  end: number;
  label: string;
}

export interface MentionCandidate extends DirectoryEntry {
  /** Display disambiguation when names collide. */
  disambiguation?: string;
}

export interface MentionDispatchTarget {
  agentId: string;
  reason: string;
  idempotencyKey: string;
}

/**
 * E04 — search authorized members/aliases for @ picker.
 */
export function searchMentionCandidates(
  entries: DirectoryEntry[],
  query: string,
): MentionCandidate[] {
  const q = query.trim().toLowerCase();
  const matched = entries.filter((entry) => {
    if (!q) return true;
    const hay = [
      entry.label,
      entry.id,
      entry.jobTitle ?? '',
      ...(entry.aliases ?? []),
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });

  const byLabel = new Map<string, MentionCandidate[]>();
  for (const entry of matched) {
    const key = entry.label.toLowerCase();
    const list = byLabel.get(key) ?? [];
    list.push({
      ...entry,
      disambiguation:
        entry.kind === 'agent'
          ? `${entry.jobTitle ?? entry.capabilitySummary ?? entry.id}`
          : entry.orgUnitId,
    });
    byLabel.set(key, list);
  }

  return [...byLabel.values()]
    .flatMap((group) =>
      group.length === 1
        ? [{ ...group[0], disambiguation: undefined }]
        : group,
    )
    .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
}

/**
 * E04.02 / E04.04 — validate mention spans against current text + membership.
 */
export function validateStructuredMentions(input: {
  content: string;
  mentions: StructuredMention[];
  activeMemberIds: Set<string>;
}): { ok: true; mentions: StructuredMention[] } | { ok: false; reason: string } {
  const sorted = [...input.mentions].sort((a, b) => a.start - b.start);
  for (let index = 0; index < sorted.length; index += 1) {
    const mention = sorted[index];
    if (mention.start < 0 || mention.end <= mention.start) {
      return { ok: false, reason: 'invalid_span' };
    }
    if (index > 0 && sorted[index - 1].end > mention.start) {
      return { ok: false, reason: 'overlapping_span' };
    }
    if (mention.end > input.content.length) {
      return { ok: false, reason: 'span_out_of_range' };
    }
    if (input.content[mention.start] !== '@') {
      return { ok: false, reason: 'missing_at' };
    }
    const slice = input.content.slice(mention.start + 1, mention.end);
    if (slice.trim() !== mention.label.trim()) {
      return { ok: false, reason: 'label_mismatch' };
    }
    const memberKey = `${mention.kind}:${mention.id}`;
    if (!input.activeMemberIds.has(memberKey)) {
      return { ok: false, reason: 'not_member' };
    }
  }
  return { ok: true, mentions: sorted };
}

/**
 * E05 — only agent mentions become dispatch targets; humans are social-only.
 */
export function planMentionDispatches(input: {
  mentions: StructuredMention[];
  messageId: string;
}): MentionDispatchTarget[] {
  const agents = input.mentions.filter((item) => item.kind === 'agent');
  return agents.map((agent, index) => ({
    agentId: agent.id,
    reason: `explicit_at:${agent.label}`,
    idempotencyKey: `${input.messageId}:dispatch:${agent.id}:${index}`,
  }));
}

/** Plain `@Name` text without structured mention must not forge dispatch. */
export function detectForgedPlaintextMentions(
  content: string,
  structured: StructuredMention[],
): string[] {
  const covered = new Set(structured.map((item) => `${item.start}:${item.end}`));
  const forged: string[] = [];
  const pattern = /@([^\s@]{1,64})/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(content))) {
    const start = match.index;
    const end = start + match[0].length;
    if (!covered.has(`${start}:${end}`)) {
      forged.push(match[1]);
    }
  }
  return forged;
}
