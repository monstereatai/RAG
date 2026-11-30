/**
 * E14.01 — pin / mute / unread cursor via Redis (no schema migration).
 */

import { Injectable } from '@nestjs/common';
import { RedisProvider } from '../../providers/redis/redis.provider';

export interface GroupMessagePrefs {
  pinnedMessageIds: string[];
  muted: boolean;
  unreadCursor?: string;
  updatedAt: string;
}

const PREFS_TTL_SECONDS = 365 * 24 * 60 * 60;
const MAX_PINNED = 50;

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
    const raw = await this.redis.get(this.key(tenantId, userId, groupId));
    if (!raw) {
      return {
        pinnedMessageIds: [],
        muted: false,
        updatedAt: new Date(0).toISOString(),
      };
    }
    try {
      const parsed = JSON.parse(raw) as GroupMessagePrefs;
      return {
        pinnedMessageIds: Array.isArray(parsed.pinnedMessageIds)
          ? parsed.pinnedMessageIds.slice(0, MAX_PINNED)
          : [],
        muted: !!parsed.muted,
        unreadCursor:
          typeof parsed.unreadCursor === 'string'
            ? parsed.unreadCursor
            : undefined,
        updatedAt: parsed.updatedAt || new Date(0).toISOString(),
      };
    } catch {
      return {
        pinnedMessageIds: [],
        muted: false,
        updatedAt: new Date(0).toISOString(),
      };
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
    const current = await this.get(tenantId, userId, groupId);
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
      unreadCursor:
        patch.unreadCursor === null
          ? undefined
          : (patch.unreadCursor ?? current.unreadCursor),
      updatedAt: new Date().toISOString(),
    };
    await this.redis.set(
      this.key(tenantId, userId, groupId),
      JSON.stringify(next),
      PREFS_TTL_SECONDS,
    );
    return next;
  }
}

/** Capability probe — Redis-backed prefs are supported. */
export function groupMessagePrefCapability(
  feature: 'pin' | 'mute' | 'unread_cursor',
): { supported: true; store: 'redis'; feature: string } {
  return { supported: true, store: 'redis', feature };
}
