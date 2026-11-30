/**
 * K04–K08 — file/artifact aggregation, preview trust, version diff, delivery pack.
 */

export interface FileCenterItem {
  id: string;
  source: 'attachment' | 'artifact' | 'source' | 'report';
  version: string;
  filename: string;
  mimeType: string;
  contentHash?: string;
}

export function aggregateFileCenter(items: FileCenterItem[]): FileCenterItem[] {
  return [...items].sort((a, b) => a.id.localeCompare(b.id));
}

export function chooseTrustedPreviewer(item: FileCenterItem): {
  previewer: 'image' | 'markdown' | 'pdf' | 'unsupported';
  reason: string;
} {
  const ext = item.filename.split('.').pop()?.toLowerCase() ?? '';
  const mime = item.mimeType.toLowerCase();
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) {
    return { previewer: 'image', reason: 'mime_or_ext_image' };
  }
  if (mime.includes('markdown') || ext === 'md') {
    return { previewer: 'markdown', reason: 'mime_or_ext_markdown' };
  }
  if (mime === 'application/pdf' || ext === 'pdf') {
    return { previewer: 'pdf', reason: 'mime_or_ext_pdf' };
  }
  return { previewer: 'unsupported', reason: 'untrusted_or_unknown_type' };
}

export function assertOriginalStorageCapability(input: {
  objectStorageConfigured: boolean;
}): { ok: boolean; blocker?: string } {
  if (!input.objectStorageConfigured) {
    return { ok: false, blocker: 'object_storage_not_configured' };
  }
  return { ok: true };
}

export function buildArtifactVersionPair(input: {
  base: FileCenterItem;
  head: FileCenterItem;
}): { baseId: string; headId: string; sameFamily: boolean } {
  return {
    baseId: input.base.id,
    headId: input.head.id,
    sameFamily: input.base.source === input.head.source,
  };
}

export function buildDeliveryManifest(input: {
  artifacts: FileCenterItem[];
  version: string;
  verificationId?: string;
  approvalId?: string;
}): {
  version: string;
  artifactIds: string[];
  verificationId?: string;
  approvalId?: string;
} {
  return {
    version: input.version,
    artifactIds: input.artifacts.map((item) => item.id),
    verificationId: input.verificationId,
    approvalId: input.approvalId,
  };
}
