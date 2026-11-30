/**
 * L06 — fan-out in-app + external channels with per-channel status tracking.
 */

import {
  ChannelDeliveryOutbox,
  type OutboxRecord,
} from './channel-delivery-outbox';
import type { NotificationRecord } from './notification-center';
import { buildChannelReply } from './channel-adapter-contract';

export type NotifyChannel = 'in_app' | 'desktop' | 'dingtalk' | 'wecom';

export interface UserNotifyPrefs {
  userId: string;
  channels: NotifyChannel[];
  desktopDeepLinkSupported?: boolean;
}

export interface ChannelNotifyStatus {
  channel: NotifyChannel;
  status: 'queued' | 'sent' | 'failed' | 'skipped';
  outbox?: OutboxRecord;
  reason?: string;
}

export function selectNotifyChannels(
  prefs: UserNotifyPrefs,
  eventPriority: 'low' | 'normal' | 'high' | 'urgent',
): NotifyChannel[] {
  const base = prefs.channels.filter((c) => c !== 'desktop' || prefs.desktopDeepLinkSupported);
  if (eventPriority === 'low') {
    return base.filter((c) => c === 'in_app');
  }
  return base;
}

export function formatChannelNotifyBody(
  channel: NotifyChannel,
  notification: Pick<NotificationRecord, 'title' | 'body' | 'resourceLink'>,
): { kind: 'text' | 'markdown' | 'secure_link'; text: string } {
  if (channel === 'dingtalk' || channel === 'wecom') {
    const link = notification.resourceLink
      ? `\n[打开](${notification.resourceLink})`
      : '';
    return {
      kind: 'markdown',
      text: `**${notification.title}**\n${notification.body}${link}`,
    };
  }
  return { kind: 'text', text: `${notification.title}: ${notification.body}` };
}

export function fanoutNotification(input: {
  notification: NotificationRecord;
  prefs: UserNotifyPrefs;
  outbox: ChannelDeliveryOutbox;
  creds: { dingtalk?: boolean; wecom?: boolean };
  mode: 'mock' | 'live';
}): ChannelNotifyStatus[] {
  const channels = selectNotifyChannels(
    input.prefs,
    input.notification.priority,
  );
  const results: ChannelNotifyStatus[] = [];

  for (const channel of channels) {
    if (channel === 'in_app' || channel === 'desktop') {
      results.push({ channel, status: 'sent' });
      continue;
    }

    const formatted = formatChannelNotifyBody(channel, input.notification);
    const reply = buildChannelReply({
      channel,
      payload: { kind: formatted.kind, text: formatted.text },
      mode: input.mode,
      creds: input.creds,
    });
    if (!reply.accepted) {
      results.push({
        channel,
        status: 'failed',
        reason: reply.blocker ?? 'channel_blocked',
      });
      continue;
    }

    const record = input.outbox.enqueue({
      idempotencyKey: `${input.notification.uniqueKey}:${channel}`,
      businessReceiptId: input.notification.id,
      channel,
      payloadHash: formatted.text.length.toString(16),
    });
    if (input.mode === 'mock') {
      input.outbox.markSuccess(record.idempotencyKey, `mock_${channel}`);
    }
    results.push({
      channel,
      status: input.mode === 'mock' ? 'sent' : 'queued',
      outbox: input.outbox.get(record.idempotencyKey),
    });
  }

  return results;
}
