/**
 * L05 — in-app notification center (types, unread, authz at click).
 */

export type NotificationType =
  | 'task'
  | 'approval'
  | 'alert'
  | 'handoff'
  | 'system';

export type NotificationPriority = 'low' | 'normal' | 'high' | 'urgent';

export interface NotificationRecord {
  id: string;
  tenantId: string;
  audienceUserId: string;
  type: NotificationType;
  priority: NotificationPriority;
  title: string;
  body: string;
  resourceLink?: string;
  uniqueKey: string;
  read: boolean;
  createdAt: string;
  muted?: boolean;
}

export class NotificationCenter {
  private readonly items = new Map<string, NotificationRecord>();
  private readonly subscriptions = new Map<string, Set<NotificationType>>();
  private readonly dnd = new Set<string>();

  private userKey(tenantId: string, userId: string) {
    return `${tenantId}::${userId}`;
  }

  subscribe(
    tenantId: string,
    userId: string,
    types: NotificationType[],
  ): void {
    this.subscriptions.set(this.userKey(tenantId, userId), new Set(types));
  }

  setDoNotDisturb(tenantId: string, userId: string, enabled: boolean): void {
    const key = this.userKey(tenantId, userId);
    if (enabled) this.dnd.add(key);
    else this.dnd.delete(key);
  }

  emit(input: Omit<NotificationRecord, 'id' | 'read' | 'createdAt' | 'muted'>): {
    created: boolean;
    notification?: NotificationRecord;
  } {
    const existing = [...this.items.values()].find(
      (n) =>
        n.uniqueKey === input.uniqueKey &&
        n.tenantId === input.tenantId &&
        n.audienceUserId === input.audienceUserId,
    );
    if (existing) return { created: false, notification: existing };

    const subKey = this.userKey(input.tenantId, input.audienceUserId);
    const subs = this.subscriptions.get(subKey);
    if (subs && !subs.has(input.type)) {
      return { created: false };
    }

    const muted = this.dnd.has(subKey);
    const notification: NotificationRecord = {
      ...input,
      id: `n_${this.items.size + 1}`,
      read: false,
      createdAt: new Date().toISOString(),
      muted,
    };
    this.items.set(notification.id, notification);
    return { created: true, notification };
  }

  markRead(id: string, userId: string): void {
    const item = this.items.get(id);
    if (!item || item.audienceUserId !== userId) {
      throw new Error('notification_not_found');
    }
    item.read = true;
  }

  list(input: {
    tenantId: string;
    userId: string;
    unreadOnly?: boolean;
    type?: NotificationType;
  }): NotificationRecord[] {
    return [...this.items.values()]
      .filter(
        (n) =>
          n.tenantId === input.tenantId &&
          n.audienceUserId === input.userId &&
          (!input.unreadOnly || !n.read) &&
          (!input.type || n.type === input.type),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** L05.04 — re-check authorization before revealing resource deep link. */
  resolveDeepLink(input: {
    notificationId: string;
    userId: string;
    stillAuthorized: boolean;
  }): { allowed: boolean; link?: string; reason?: string } {
    const item = this.items.get(input.notificationId);
    if (!item || item.audienceUserId !== input.userId) {
      return { allowed: false, reason: 'not_found' };
    }
    if (!input.stillAuthorized) {
      item.resourceLink = undefined;
      item.body = '[access revoked]';
      return { allowed: false, reason: 'authorization_revoked' };
    }
    return { allowed: true, link: item.resourceLink };
  }
}
