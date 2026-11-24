import React from 'react';
import {
  downloadArtifact,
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
  source: WorkspaceFileSource;
  title: string;
  filename: string;
  mimeType?: string | null;
  size: number;
  status?: string;
  createdAt: string;
  content?: string;
  errorMessage?: string | null;
  qaArtifact?: GeneratedArtifact;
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
    }),
  );

  return [...attachments, ...qaArtifacts, ...productionArtifacts];
}

function responseData<T>(response: unknown): T[] {
  return asArray<T>(unwrapData<T[]>(response));
}

export function useWorkspaceData(
  threadId: string | undefined,
  attachments: ConversationAttachment[] = [],
  isWorkflow = false,
  refreshKey = 0,
) {
  const [state, setState] = React.useState({
    threadId: '',
    qaArtifacts: [] as GeneratedArtifact[],
    productionArtifacts: [] as ProductionArtifactVersion[],
    loading: false,
    error: undefined as string | undefined,
  });
  const requestVersion = React.useRef(0);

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
    setState((current) => ({
      threadId,
      qaArtifacts: current.threadId === threadId ? current.qaArtifacts : [],
      productionArtifacts:
        current.threadId === threadId ? current.productionArtifacts : [],
      loading: true,
      error: undefined,
    }));

    const load = async () => {
      if (busy) return;
      busy = true;
      const nextController = new AbortController();
      controller = nextController;
      try {
        const [artifactResult, productionResult] = await Promise.allSettled([
          getArtifacts(threadId, nextController.signal),
          isWorkflow
            ? getProductionWorkflowArtifacts(threadId)
            : Promise.resolve(null),
        ]);
        if (
          !active ||
          nextController.signal.aborted ||
          version !== requestVersion.current
        ) {
          return;
        }
        const qaArtifacts =
          artifactResult.status === 'fulfilled'
            ? responseData<GeneratedArtifact>(artifactResult.value)
            : [];
        const productionArtifacts =
          productionResult?.status === 'fulfilled'
            ? responseData<ProductionArtifactVersion>(productionResult.value)
            : [];
        setState({
          threadId,
          qaArtifacts,
          productionArtifacts,
          loading: false,
          error:
            artifactResult.status === 'rejected' ||
            productionResult?.status === 'rejected'
              ? '部分工作区文件加载失败'
              : undefined,
        });
      } finally {
        busy = false;
        if (controller === nextController) controller = undefined;
      }
    };

    void load();
    const timer = window.setInterval(() => void load(), 2500);

    return () => {
      active = false;
      window.clearInterval(timer);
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
          })
        : [],
    [attachments, matchesThread, state.productionArtifacts, state.qaArtifacts, threadId],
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

export async function loadWorkspacePreviewContent(file: WorkspaceFile) {
  if (file.source === 'attachment') return file.content ?? '';
  if (file.source === 'qa-artifact') {
    return (await getArtifactDownloadBlob(file.id)).text();
  }

  const response = await getProductionArtifactSource(file.threadId, file.id);
  const source = unwrapData<{ files?: Record<string, string> }>(response);
  const files = source?.files ?? {};
  const fileEntries = Object.entries(files);
  const sourceContent =
    files[file.filename] ?? (fileEntries.length === 1 ? fileEntries[0][1] : undefined);
  if (typeof sourceContent !== 'string') {
    throw new Error('产物没有可查看的源文件');
  }
  return sourceContent;
}

export async function loadWorkspacePreviewBlob(file: WorkspaceFile) {
  if (file.source === 'qa-artifact') {
    return getArtifactDownloadBlob(file.id);
  }
  if (file.source === 'production-artifact') {
    const response = await downloadProductionArtifact(file.threadId, file.id);
    if (!response.ok) throw new Error(`下载失败（HTTP ${response.status}）`);
    return response.blob();
  }
  throw new Error('附件原始文件不可下载');
}

export function canDownloadWorkspaceFile(file: WorkspaceFile) {
  return file.source !== 'attachment';
}

export async function downloadWorkspaceFile(file: WorkspaceFile) {
  if (file.source === 'attachment') {
    throw new Error('当前接口只提供附件解析文本，无法下载原始文件');
  }
  if (file.source === 'qa-artifact') {
    return downloadArtifact(file.id, file.filename);
  }

  const response = await downloadProductionArtifact(file.threadId, file.id);
  if (!response.ok) throw new Error(`下载失败（HTTP ${response.status}）`);
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = file.filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
