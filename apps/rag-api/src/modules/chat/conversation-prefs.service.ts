/**
 * B15.03 — cross-device conversation pin/archive prefs via Redis (no DB migration).
 */

import { Injectable } from '@nestjs/common';
import { RedisProvider } from '../../providers/redis/redis.provider';
import { ConversationService } from './conversation.service';

export interface ConversationPrefs {
  pinned: boolean;
  archived: boolean;
  updatedAt: string;
}

const PREFS_TTL_SECONDS = 365 * 24 * 60 * 60;

@Injectable()
export class ConversationPrefsService {
  constructor(
    private readonly redis: RedisProvider,
    private readonly conversations: ConversationService,
  ) {}

  private key(tenantId: string | undefined, userId: string, threadId: string) {
    return `convprefs:v1:${tenantId?.trim() || '_'}:${userId}:${threadId}`;
  }

  async get(
    threadId: string,
    userId: string,
    tenantId?: string,
  ): Promise<ConversationPrefs> {
    await this.conversations.assertAccessible(threadId, userId, tenantId);
    const raw = await this.redis.get(this.key(tenantId, userId, threadId));
    if (!raw) {
      return {
        pinned: false,
        archived: false,
        updatedAt: new Date(0).toISOString(),
      };
    }
    try {
      const parsed = JSON.parse(raw) as ConversationPrefs;
      return {
        pinned: !!parsed.pinned,
        archived: !!parsed.archived,
        updatedAt: parsed.updatedAt || new Date(0).toISOString(),
      };
    } catch {
      return {
        pinned: false,
        archived: false,
        updatedAt: new Date(0).toISOString(),
      };
    }
  }

  async patch(
    threadId: string,
    userId: string,
    tenantId: string | undefined,
    patch: { pinned?: boolean; archived?: boolean },
  ): Promise<ConversationPrefs> {
    await this.conversations.assertAccessible(threadId, userId, tenantId);
    const current = await this.get(threadId, userId, tenantId);
    const next: ConversationPrefs = {
      pinned: patch.pinned ?? current.pinned,
      archived: patch.archived ?? current.archived,
      updatedAt: new Date().toISOString(),
    };
    await this.redis.set(
      this.key(tenantId, userId, threadId),
      JSON.stringify(next),
      PREFS_TTL_SECONDS,
    );
    return next;
  }

  async mergeIntoList<T extends { threadId: string }>(
    items: T[],
    userId: string,
    tenantId?: string,
  ): Promise<Array<T & { pinned: boolean; archived: boolean }>> {
    const merged: Array<T & { pinned: boolean; archived: boolean }> = [];
    for (const item of items) {
      const prefs = await this.get(item.threadId, userId, tenantId).catch(
        () => ({
          pinned: false,
          archived: false,
          updatedAt: new Date(0).toISOString(),
        }),
      );
      merged.push({
        ...item,
        pinned: prefs.pinned,
        archived: prefs.archived,
      });
    }
    return merged.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (a.archived !== b.archived) return a.archived ? 1 : -1;
      return 0;
    });
  }

  async clear(
    threadId: string,
    userId: string,
    tenantId?: string,
  ): Promise<void> {
    await this.redis.del(this.key(tenantId, userId, threadId));
  }
}
