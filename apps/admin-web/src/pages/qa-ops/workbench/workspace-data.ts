import React from 'react';
import { requireAvailableWorkbenchRead } from '../qa-ops-controller-utils';
import {
  getArtifactDownloadBlob,
  getArtifacts,
  type ConversationAttachment,
  type GeneratedArtifact,
} from '../service';
import {
  downloadProductionArtifact,
  getProductionArtifactSource,
  getProductionWorkflowArtifacts,
  unwrapData,
  type ProductionArtifactVersion,
} from '../../agent-ops/service';

export type WorkspaceFileSource =
  | 'attachment'
  | 'qa-artifact'
  | 'production-artifact';

export interface WorkspaceFile {
  key: string;
  id: string;
  threadId: string;
  cacheScope?: string;
  source: WorkspaceFileSource;
  title: string;
  filename: string;
  mimeType?: string | null;
  size: number;
  status?: string;
  createdAt: string;
  updatedAt?: string;
  revision?: string;
  previewRevision?: string;
  taskId?: string;
  sourcePath?: string;
  contentSource?: ConversationAttachment['contentSource'];
  truncated?: boolean;
  content?: string;
  errorMessage?: string | null;
  qaArtifact?: GeneratedArtifact;
}

const PREVIEW_CACHE_LIMIT = 12;
const PREVIEW_CACHE_MAX_ENTRY_BYTES = 8 * 1024 * 1024;
const PREVIEW_CACHE_MAX_BYTES = 64 * 1024 * 1024;
const ACTIVE_ARTIFACT_POLL_INTERVAL = 2_500;
const IDLE_ARTIFACT_POLL_INTERVAL = 30_000;
const HIDDEN_ARTIFACT_POLL_INTERVAL = 30_000;
const MAX_ARTIFACT_RETRY_INTERVAL = 120_000;

type WorkspacePreviewCachePayload =
  | { kind: 'content'; value: string }
  | { kind: 'blob'; value: Blob };

type WorkspacePreviewCacheValue = WorkspacePreviewCachePayload & { bytes: number };

const workspacePreviewCache = new Map<string, WorkspacePreviewCacheValue>();
let workspacePreviewCacheBytes = 0;

function readMetadataString(
  metadata: Record<string, unknown> | null | undefined,
  keys: string[],
) {
  for (const key of keys) {
    const value = metadata?.[key];
    if (typeof value === 'string' || typeof value === 'number') {
      return String(value);
    }
  }
  return undefined;
}

function cacheWorkspacePreview(key: string, value: WorkspacePreviewCacheValue) {
  const previous = workspacePreviewCache.get(key);
  if (previous) workspacePreviewCacheBytes -= previous.bytes;
  if (value.bytes > PREVIEW_CACHE_MAX_ENTRY_BYTES) {
    workspacePreviewCache.delete(key);
    return;
  }
  workspacePreviewCache.delete(key);
  workspacePreviewCache.set(key, value);
  workspacePreviewCacheBytes += value.bytes;
  while (
    workspacePreviewCache.size > PREVIEW_CACHE_LIMIT ||
    workspacePreviewCacheBytes > PREVIEW_CACHE_MAX_BYTES
  ) {
    const oldestKey = workspacePreviewCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = workspacePreviewCache.get(oldestKey);
    if (oldest) workspacePreviewCacheBytes -= oldest.bytes;
    workspacePreviewCache.delete(oldestKey);
  }
}

function getCachedWorkspacePreview(key: string, kind: WorkspacePreviewCacheValue['kind']) {
  const cached = workspacePreviewCache.get(key);
  if (!cached || cached.kind !== kind) return undefined;
  workspacePreviewCache.delete(key);
  workspacePreviewCache.set(key, cached);
  return cached.value;
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new DOMException('The operation was aborted', 'AbortError');
  }
}

export function workspacePreviewKey(file: WorkspaceFile) {
  return JSON.stringify([
    file.cacheScope ?? null,
    file.threadId,
    file.source,
    file.id,
    file.previewRevision ?? file.revision ?? '',
    file.mimeType ?? '',
    file.status ?? '',
  ]);
}

export function invalidateWorkspacePreviewCache(file?: WorkspaceFile) {
  if (!file) {
    workspacePreviewCache.clear();
    workspacePreviewCacheBytes = 0;
    return;
  }
  const key = workspacePreviewKey(file);
  const cached = workspacePreviewCache.get(key);
  if (cached) workspacePreviewCacheBytes -= cached.bytes;
  workspacePreviewCache.delete(key);
}

export function getWorkspacePreviewCacheSize() {
  return workspacePreviewCache.size;
}

export function getWorkspacePreviewCacheBytes() {
  return workspacePreviewCacheBytes;
}

export function safeWorkspaceFilename(filename: string) {
  const basename = filename.split(/[\\/]/).pop() ?? '';
  const safe = Array.from(basename)
    .filter((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return codePoint > 0x1f && codePoint !== 0x7f;
    })
    .join('')
    .trim();
  return safe && safe !== '.' && safe !== '..' ? safe : 'download';
}

export interface WorkspaceData {
  threadId: string;
  files: WorkspaceFile[];
  qaArtifacts: GeneratedArtifact[];
  loading: boolean;
  error?: string;
}

const asArray = <T,>(value: unknown): T[] =>
  Array.isArray(value) ? (value as T[]) : [];

export function buildWorkspaceFiles(input: {
  threadId: string;
  attachments?: ConversationAttachment[];
  qaArtifacts?: GeneratedArtifact[];
  productionArtifacts?: ProductionArtifactVersion[];
}): WorkspaceFile[] {
  const { threadId } = input;
  const attachments = (input.attachments ?? []).map<WorkspaceFile>(
    (attachment) => ({
      key: `attachment:${attachment.id}`,
      id: attachment.id,
      threadId,
      source: 'attachment',
      title: attachment.filename,
      filename: attachment.filename,
      mimeType: attachment.mimeType,
      size: attachment.size,
      status: attachment.status,
      createdAt: attachment.createdAt,
      previewRevision: attachment.createdAt,
      contentSource: attachment.contentSource,
      truncated: attachment.truncated,
      content: attachment.content,
      errorMessage: attachment.errorMessage,
    }),
  );
  const qaArtifacts = (input.qaArtifacts ?? [])
    .filter((artifact) => artifact.threadId === threadId)
    .map<WorkspaceFile>((artifact) => ({
      key: `qa-artifact:${artifact.id}`,
      id: artifact.id,
      threadId,
      source: 'qa-artifact',
      title: artifact.title,
      filename: artifact.filename,
      mimeType: artifact.contentType,
      size: artifact.size,
      status: artifact.status,
      createdAt: artifact.createdAt,
      updatedAt: artifact.updatedAt,
      previewRevision: artifact.updatedAt || artifact.createdAt,
      errorMessage: artifact.errorMessage,
      qaArtifact: artifact,
    }));
  const productionArtifacts = (input.productionArtifacts ?? []).map<WorkspaceFile>(
    (artifact) => ({
      key: `production-artifact:${artifact.id}`,
      id: artifact.id,
      threadId,
      source: 'production-artifact',
      title: artifact.title,
      filename: artifact.filename,
      mimeType: null,
      size: artifact.size,
      status: artifact.status,
      createdAt: artifact.createdAt,
      updatedAt: readMetadataString(artifact.metadata, ['updatedAt']),
      revision: readMetadataString(artifact.metadata, ['version', 'revision']),
      previewRevision: readMetadataString(artifact.metadata, [
        'version',
        'revision',
        'updatedAt',
      ]),
      taskId: readMetadataString(artifact.metadata, ['codingTaskId', 'taskId']),
      sourcePath: readMetadataString(artifact.metadata, ['sourcePath', 'path']),
    }),
  );

  return [...attachments, ...qaArtifacts, ...productionArtifacts];
}

function responseData<T>(response: unknown): T[] {
  return asArray<T>(unwrapData<T[]>(response));
}

export function getWorkspacePollDelay(
  current: Pick<WorkspaceData, 'threadId' | 'qaArtifacts'> & {
    productionArtifacts?: ProductionArtifactVersion[];
  },
  visibility: 'visible' | 'hidden',
) {
  if (visibility === 'hidden') return HIDDEN_ARTIFACT_POLL_INTERVAL;
  const hasPendingArtifact = [
    ...current.qaArtifacts.map((artifact) => artifact.status),
    ...(current.productionArtifacts ?? []).map((artifact) => artifact.status),
  ].some((status) => ['queued', 'generating', 'uploading', 'pending', 'running', 'processing'].includes(status.toLowerCase()));
  return hasPendingArtifact
    ? ACTIVE_ARTIFACT_POLL_INTERVAL
    : IDLE_ARTIFACT_POLL_INTERVAL;
}

export function useWorkspaceData(
  threadId: string | undefined,
  attachments: ConversationAttachment[] = [],
  isWorkflow = false,
  refreshKey = 0,
  cacheScope?: string,
) {
  const [state, setState] = React.useState({
    threadId: '',
    qaArtifacts: [] as GeneratedArtifact[],
    productionArtifacts: [] as ProductionArtifactVersion[],
    loading: false,
    error: undefined as string | undefined,
  });
  const requestVersion = React.useRef(0);
  const stateRef = React.useRef(state);
  stateRef.current = state;

  React.useEffect(() => {
    const version = ++requestVersion.current;
    if (!threadId) {
      setState({
        threadId: '',
        qaArtifacts: [],
        productionArtifacts: [],
        loading: false,
        error: undefined,
      });
      return;
    }

    let active = true;
    let busy = false;
    let controller: AbortController | undefined;
    let timer: number | undefined;
    let consecutiveFailures = 0;
    const previous = stateRef.current;
    let latest = {
      threadId,
      qaArtifacts: previous.threadId === threadId ? previous.qaArtifacts : [],
      productionArtifacts:
        isWorkflow && previous.threadId === threadId
          ? previous.productionArtifacts
          : [],
    };
    setState({
      ...latest,
      loading: true,
      error: previous.threadId === threadId ? previous.error : undefined,
    });

    const load = async () => {
      if (busy) return;
      busy = true;
      const nextController = new AbortController();
      controller = nextController;
      try {
        const [artifactResult, productionResult] = await Promise.allSettled([
          getArtifacts(threadId, nextController.signal).then(requireAvailableWorkbenchRead),
          isWorkflow
            ? getProductionWorkflowArtifacts(threadId, nextController.signal)
                .then(requireAvailableWorkbenchRead)
            : Promise.resolve(null),
        ]);
        if (
          !active ||
          nextController.signal.aborted ||
          version !== requestVersion.current
        ) {
          return;
        }
        const failed =
          artifactResult.status === 'rejected' ||
          productionResult.status === 'rejected';
        consecutiveFailures = failed ? consecutiveFailures + 1 : 0;
        latest = {
          threadId,
          qaArtifacts:
            artifactResult.status === 'fulfilled'
              ? responseData<GeneratedArtifact>(artifactResult.value)
              : latest.qaArtifacts,
          productionArtifacts:
            productionResult.status === 'fulfilled'
              ? responseData<ProductionArtifactVersion>(productionResult.value)
              : latest.productionArtifacts,
        };
        setState({
          ...latest,
          loading: false,
          error: failed ? '工作区文件刷新失败，部分数据可能已过期' : undefined,
        });
      } finally {
        busy = false;
        if (controller === nextController) controller = undefined;
      }
    };

    const clearTimer = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = undefined;
    };
    const schedule = () => {
      clearTimer();
      if (!active) return;
      if (document.visibilityState === 'hidden') return;
      const delay = Math.min(
        getWorkspacePollDelay(latest, 'visible') * 2 ** consecutiveFailures,
        MAX_ARTIFACT_RETRY_INTERVAL,
      );
      timer = window.setTimeout(async () => {
        timer = undefined;
        if (!active) return;
        if (document.visibilityState !== 'hidden') await load();
        schedule();
      }, delay);
    };
    const onVisibilityChange = () => {
      clearTimer();
      if (document.visibilityState === 'hidden') return;
      void load().finally(schedule);
    };
    void load().finally(schedule);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      active = false;
      clearTimer();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      controller?.abort();
    };
  }, [isWorkflow, refreshKey, threadId]);

  const matchesThread = state.threadId === (threadId ?? '');
  const files = React.useMemo(
    () =>
      threadId
        ? buildWorkspaceFiles({
            threadId,
            attachments,
            qaArtifacts: matchesThread ? state.qaArtifacts : [],
            productionArtifacts: matchesThread ? state.productionArtifacts : [],
          }).map((file) => ({ ...file, cacheScope }))
        : [],
    [attachments, cacheScope, matchesThread, state.productionArtifacts, state.qaArtifacts, threadId],
  );

  if (!matchesThread) {
    return {
      threadId: threadId ?? '',
      files: [],
      qaArtifacts: [],
      loading: Boolean(threadId),
      error: undefined,
    };
  }

  return {
    ...state,
    qaArtifacts: state.qaArtifacts.filter(
      (artifact) => artifact.threadId === threadId,
    ),
    files,
  };
}

export async function loadWorkspacePreviewContent(
  file: WorkspaceFile,
  signal?: AbortSignal,
) {
  const key = workspacePreviewKey(file);
  const cached = getCachedWorkspacePreview(key, 'content');
  if (typeof cached === 'string') return cached;
  throwIfAborted(signal);
  if (file.source === 'attachment') {
    const content = file.content ?? '';
    cacheWorkspacePreview(key, { kind: 'content', value: content, bytes: content.length * 2 });
    return content;
  }
  if (file.source === 'qa-artifact') {
    const content = await (await getArtifactDownloadBlob(file.id, signal)).text();
    throwIfAborted(signal);
    cacheWorkspacePreview(key, { kind: 'content', value: content, bytes: content.length * 2 });
    return content;
  }

  const response = await getProductionArtifactSource(file.threadId, file.id, signal);
  throwIfAborted(signal);
  const source = unwrapData<{ files?: Record<string, string> }>(response);
  const files = source?.files ?? {};
  const fileEntries = Object.entries(files);
  const sourcePath = file.sourcePath ?? file.filename;
  const matchingPath =
    sourcePath in files
      ? sourcePath
      : fileEntries.find(([path]) => path.split('/').pop() === sourcePath)?.[0];
  const sourceContent =
    (matchingPath ? files[matchingPath] : undefined) ??
    (fileEntries.length === 1 ? fileEntries[0][1] : undefined);
  if (typeof sourceContent !== 'string') {
    throw new Error('产物没有可查看的源文件');
  }
  cacheWorkspacePreview(key, {
    kind: 'content',
    value: sourceContent,
    bytes: sourceContent.length * 2,
  });
  return sourceContent;
}

export async function loadWorkspacePreviewBlob(
  file: WorkspaceFile,
  signal?: AbortSignal,
) {
  const key = workspacePreviewKey(file);
  const cached = getCachedWorkspacePreview(key, 'blob');
  if (cached instanceof Blob) return cached;
  throwIfAborted(signal);
  if (file.source === 'qa-artifact') {
    const blob = await getArtifactDownloadBlob(file.id, signal);
    throwIfAborted(signal);
    cacheWorkspacePreview(key, { kind: 'blob', value: blob, bytes: blob.size });
    return blob;
  }
  if (file.source === 'production-artifact') {
    const response = await downloadProductionArtifact(file.threadId, file.id, signal);
    if (!response.ok) throw new Error(`下载失败（HTTP ${response.status}）`);
    const blob = await response.blob();
    throwIfAborted(signal);
    cacheWorkspacePreview(key, { kind: 'blob', value: blob, bytes: blob.size });
    return blob;
  }
  throw new Error('附件原始文件不可下载');
}

export function canDownloadWorkspaceFile(file: WorkspaceFile) {
  return file.source !== 'attachment';
}

export async function downloadWorkspaceFile(
  file: WorkspaceFile,
  signal?: AbortSignal,
) {
  if (file.source === 'attachment') {
    throw new Error('当前接口只提供附件解析文本，无法下载原始文件');
  }
  const blob = await loadWorkspacePreviewBlob(file, signal);
  throwIfAborted(signal);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = safeWorkspaceFilename(file.filename);
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
