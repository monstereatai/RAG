import type { SideEffectReceipt } from '../agent-core/side-effect-receipt';

/**
 * E09 — versioned message cards bound to real run/receipt state (not fake %).
 */
export type MessageCardType =
  | 'status'
  | 'missing_fields'
  | 'approval'
  | 'table'
  | 'chart'
  | 'file';

export interface MessageCard {
  version: 1;
  type: MessageCardType;
  runId?: string;
  receiptId?: string;
  title: string;
  body?: string;
  actions: Array<{
    id: string;
    label: string;
    enabled: boolean;
    href?: string;
  }>;
  /** Explicit machine state — never a fabricated percentage. */
  state: 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled';
}

export function cardFromReceipt(input: {
  type: MessageCardType;
  title: string;
  receipt: SideEffectReceipt;
  runId?: string;
  canRetry: boolean;
  canOpenLink: boolean;
  linkHref?: string;
}): MessageCard {
  const state =
    input.receipt.status === 'confirmed' ||
    input.receipt.status === 'deduplicated'
      ? 'succeeded'
      : input.receipt.status === 'failed'
        ? 'failed'
        : 'pending';
  return {
    version: 1,
    type: input.type,
    runId: input.runId,
    receiptId: input.receipt.receiptId,
    title: input.title,
    body: input.receipt.errorCode,
    state,
    actions: [
      {
        id: 'open',
        label: '查看详情',
        enabled: input.canOpenLink,
        href: input.linkHref,
      },
      {
        id: 'retry',
        label: '重试',
        enabled: input.canRetry && state === 'failed',
      },
    ],
  };
}

export function downgradeUnknownCard(raw: unknown): MessageCard | null {
  if (!raw || typeof raw !== 'object') return null;
  const card = raw as Partial<MessageCard>;
  if (card.version !== 1 || !card.type || !card.title || !card.state) {
    return {
      version: 1,
      type: 'status',
      title: '不兼容的卡片已降级',
      state: 'failed',
      actions: [],
      body: 'unsupported_card_version',
    };
  }
  return card as MessageCard;
}
