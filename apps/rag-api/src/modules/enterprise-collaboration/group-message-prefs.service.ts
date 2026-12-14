/**
 * E14.01 — pin / mute / unread cursor via Redis (no schema migration).
 */

import {
  ConflictException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { RedisProvider } from '../../providers/redis/redis.provider';

export interface GroupMessagePrefs {
  pinnedMessageIds: string[];
  muted: boolean;
  unreadCursor?: string;
  updatedAt: string;
  available: boolean;
}

const PREFS_TTL_SECONDS = 365 * 24 * 60 * 60;
const MAX_PINNED = 50;
const MAX_MESSAGE_SEQUENCE = 9_223_372_036_854_775_807n;

function validMessageSequence(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^(0|[1-9][0-9]{0,18})$/.test(value) &&
    BigInt(value) <= MAX_MESSAGE_SEQUENCE
  );
}

function maxMessageSequence(
  current: string | undefined,
  requested: string | undefined,
): string | undefined {
  if (!validMessageSequence(current)) {
    return validMessageSequence(requested) ? requested : undefined;
  }
  if (!validMessageSequence(requested)) return current;
  return BigInt(requested) > BigInt(current) ? requested : current;
}

@Injectable()
export class GroupMessagePrefsService {
  constructor(private readonly redis: RedisProvider) {}

  private key(tenantId: string, userId: string, groupId: string) {
    return `groupmsgprefs:v1:${tenantId}:${userId}:${groupId}`;
  }

  async get(
    tenantId: string,
    userId: string,
    groupId: string,
  ): Promise<GroupMessagePrefs> {
    let raw: string | null;
    try {
      raw = await this.redis.getRequired(this.key(tenantId, userId, groupId));
    } catch {
      return this.empty(false);
    }
    return this.decode(raw);
  }

  private empty(available: boolean): GroupMessagePrefs {
    return {
      pinnedMessageIds: [],
      muted: false,
      updatedAt: new Date(0).toISOString(),
      available,
    };
  }

  private decode(raw: string | null): GroupMessagePrefs {
    if (!raw) return this.empty(true);
    try {
      const parsed = JSON.parse(raw) as GroupMessagePrefs;
      return {
        pinnedMessageIds: Array.isArray(parsed.pinnedMessageIds)
          ? parsed.pinnedMessageIds.slice(0, MAX_PINNED)
          : [],
        muted: !!parsed.muted,
        unreadCursor: validMessageSequence(parsed.unreadCursor)
          ? parsed.unreadCursor
          : undefined,
        updatedAt: parsed.updatedAt || new Date(0).toISOString(),
        available: true,
      };
    } catch {
      return this.empty(true);
    }
  }

  async patch(
    tenantId: string,
    userId: string,
    groupId: string,
    patch: {
      pinMessageId?: string;
      unpinMessageId?: string;
      muted?: boolean;
      unreadCursor?: string | null;
    },
  ): Promise<GroupMessagePrefs> {
    const key = this.key(tenantId, userId, groupId);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      let raw: string | null;
      try {
        raw = await this.redis.getRequired(key);
      } catch {
        throw new ServiceUnavailableException('群消息偏好暂不可用，请稍后重试');
      }
      const current = this.decode(raw);
      let pinned = [...current.pinnedMessageIds];
      if (patch.pinMessageId && !pinned.includes(patch.pinMessageId)) {
        pinned = [...pinned, patch.pinMessageId].slice(-MAX_PINNED);
      }
      if (patch.unpinMessageId) {
        pinned = pinned.filter((id) => id !== patch.unpinMessageId);
      }
      const next: GroupMessagePrefs = {
        pinnedMessageIds: pinned,
        muted: patch.muted ?? current.muted,
        unreadCursor: maxMessageSequence(
          current.unreadCursor,
          patch.unreadCursor === null
            ? undefined
            : (patch.unreadCursor ?? current.unreadCursor),
        ),
        updatedAt: new Date().toISOString(),
        available: true,
      };
      let saved: boolean;
      try {
        saved = await this.redis.compareAndSetRequired(
          key,
          raw,
          JSON.stringify(next),
          PREFS_TTL_SECONDS,
        );
      } catch {
        throw new ServiceUnavailableException('群消息偏好暂不可用，请稍后重试');
      }
      if (saved) return next;
    }
    throw new ConflictException('群消息偏好已被其他设备更新，请重试');
  }
}

/** Capability probe — Redis-backed prefs are supported. */
export function groupMessagePrefCapability(
  feature: 'pin' | 'mute' | 'unread_cursor',
): { supported: true; store: 'redis'; feature: string } {
  return { supported: true, store: 'redis', feature };
}
