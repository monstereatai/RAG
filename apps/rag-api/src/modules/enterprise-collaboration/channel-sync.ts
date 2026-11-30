/**
 * J12 — desktop group ↔ external group binding and sync visibility.
 */

import type { ExternalBindingStore } from './external-org-binding';

export type SyncVisibility = 'mirror' | 'channel_only' | 'desktop_only';

export interface SyncedChannelMessageMeta {
  channel: string;
  externalMessageId: string;
  externalGroupId: string;
  desktopGroupId: string;
  visibility: SyncVisibility;
  sourceMarker: string;
  createdAt: string;
}

/** Explicit bind; does not copy full history by default. */
export function bindDesktopExternalGroup(
  store: ExternalBindingStore,
  input: {
    channel: string;
    externalOrgId: string;
    externalGroupId: string;
    desktopGroupId: string;
    projectId?: string;
  },
): void {
  store.bindGroup({
    channel: input.channel,
    externalOrgId: input.externalOrgId,
    externalGroupId: input.externalGroupId,
    groupId: input.desktopGroupId,
    projectId: input.projectId,
  });
}

export function decideSyncVisibility(input: {
  containsSensitive?: boolean;
  channelPolicy?: 'open' | 'restricted';
}): SyncVisibility {
  if (input.containsSensitive) return 'channel_only';
  if (input.channelPolicy === 'restricted') return 'desktop_only';
  return 'mirror';
}

export class ChannelLoopDedupe {
  private readonly seen = new Set<string>();

  markOutbound(sourceMarker: string): void {
    this.seen.add(sourceMarker);
  }

  /** Drop inbound that originated from our own delivery. */
  shouldAcceptInbound(sourceMarker: string | undefined): boolean {
    if (!sourceMarker) return true;
    if (this.seen.has(sourceMarker)) return false;
    return true;
  }
}

export function attachSyncMeta(input: {
  channel: string;
  externalMessageId: string;
  externalGroupId: string;
  desktopGroupId: string;
  visibility: SyncVisibility;
}): SyncedChannelMessageMeta {
  const sourceMarker = `${input.channel}:${input.externalMessageId}`;
  return {
    ...input,
    sourceMarker,
    createdAt: new Date().toISOString(),
  };
}

export function assertViewerMayReadSynced(input: {
  visibility: SyncVisibility;
  viewerInDesktopGroup: boolean;
  viewerInExternalGroup: boolean;
}): void {
  if (input.visibility === 'mirror') {
    if (!input.viewerInDesktopGroup && !input.viewerInExternalGroup) {
      throw new Error('sync_audience_denied');
    }
    return;
  }
  if (input.visibility === 'channel_only' && !input.viewerInExternalGroup) {
    throw new Error('sync_channel_only');
  }
  if (input.visibility === 'desktop_only' && !input.viewerInDesktopGroup) {
    throw new Error('sync_desktop_only');
  }
}
