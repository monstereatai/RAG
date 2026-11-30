import { authFetchBlob, authRequest } from '@/services/rag-admin/api';

export interface QaRecord {
  id: string;
  question: string;
  answer: string;
  mode: string;
  confidence: number;
  sourcesCount: number;
  userId: string;
  createdAt: string;
  feedback?: 'positive' | 'negative' | null;
}

/** 兼容旧 API 的请求值；页面固定使用 auto，由后端做意图路由。 */
export type ChatMode = 'simple' | 'agentic' | 'auto';
export type ChatModel = 'qwen' | 'deepseek' | 'zhipu';

export type ArtifactKind =
  | 'markdown'
  | 'word'
  | 'excel'
  | 'architecture'
  | 'image';

export interface GeneratedArtifact {
  id: string;
  threadId?: string | null;
  title: string;
  kind: ArtifactKind;
  status: 'queued' | 'generating' | 'ready' | 'failed';
  filename: string;
  contentType?: string | null;
  size: number;
  errorMessage?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ArtifactShare {
  id: string;
  artifactId: string;
  visibility: 'internal' | 'external';
  token?: string;
  expiresAt?: string | null;
  maxDownloads?: number | null;
  downloadCount: number;
  revokedAt?: string | null;
}

export const QA_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const QA_ATTACHMENT_MAX_PER_THREAD = 5;
export const QA_ATTACHMENT_ACCEPT =
  '.png,.jpg,.jpeg,.gif,.webp,.bmp,.md,.markdown,.txt,.docx,.pdf';

const QA_MODEL_CONFIG_KEY = 'qa_ops_model_config';

export interface QaModelOption {
  key: ChatModel;
  label: string;
  provider: string;
  defaultModel: string;
  baseUrl: string;
  apiKeyEnv: string;
  timeoutEnv: string;
  description: string;
}

export interface QaModelConfig {
  defaultModel: ChatModel;
  enabledModels: ChatModel[];
}

export const qaModelOptions: QaModelOption[] = [
  {
    key: 'qwen',
    label: '通义千问',
    provider: 'DashScope OpenAI Compatible',
    defaultModel: 'qwen-plus',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    apiKeyEnv: 'QWEN_API_KEY',
    timeoutEnv: 'QWEN_TIMEOUT_MS',
    description: '默认问答模型，适合中文企业知识库问答。',
  },
  {
    key: 'deepseek',
    label: 'DeepSeek',
    provider: 'DeepSeek OpenAI Compatible',
    defaultModel: 'deepseek-v4-flash',
    baseUrl: 'https://api.deepseek.com',
    apiKeyEnv: 'DEEPSEEK_API_KEY',
    timeoutEnv: 'DEEPSEEK_TIMEOUT_MS',
    description: '可选问答模型，适合在后台按需切换对比回答效果。',
  },
  {
    key: 'zhipu',
    label: '智谱 GLM',
    provider: '智谱 OpenAI Compatible',
    defaultModel: 'glm-5.2',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4/',
    apiKeyEnv: 'ZHIPU_API_KEY 或 ZAI_API_KEY',
    timeoutEnv: 'ZHIPU_TIMEOUT_MS',
    description: '可选智谱 GLM 模型，支持在后台按需切换对比。',
  },
];

export const defaultQaModelConfig: QaModelConfig = {
  defaultModel: 'qwen',
  enabledModels: ['qwen', 'deepseek', 'zhipu'],
};

export function getQaModelConfig(): QaModelConfig {
  if (typeof window === 'undefined') return defaultQaModelConfig;
  const raw = window.localStorage.getItem(QA_MODEL_CONFIG_KEY);
  if (!raw) return defaultQaModelConfig;

  try {
    const parsed = JSON.parse(raw) as Partial<QaModelConfig>;
    const enabledModels = Array.isArray(parsed.enabledModels)
      ? parsed.enabledModels.filter(isChatModel)
      : defaultQaModelConfig.enabledModels;
    const defaultModel = isChatModel(parsed.defaultModel)
      ? parsed.defaultModel
      : defaultQaModelConfig.defaultModel;
    return {
      defaultModel: enabledModels.includes(defaultModel)
        ? defaultModel
        : enabledModels[0] ?? 'qwen',
      enabledModels: enabledModels.length
        ? enabledModels
        : defaultQaModelConfig.enabledModels,
    };
  } catch {
    return defaultQaModelConfig;
  }
}

export function saveQaModelConfig(config: QaModelConfig): QaModelConfig {
  const enabledModels = config.enabledModels.filter(isChatModel);
  const normalized: QaModelConfig = {
    defaultModel: enabledModels.includes(config.defaultModel)
      ? config.defaultModel
      : enabledModels[0] ?? 'qwen',
    enabledModels: enabledModels.length
      ? enabledModels
      : defaultQaModelConfig.enabledModels,
  };
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(QA_MODEL_CONFIG_KEY, JSON.stringify(normalized));
  }
  return normalized;
}

export function getEnabledQaModelOptions(config = getQaModelConfig()) {
  return qaModelOptions.filter((item) => config.enabledModels.includes(item.key));
}

function isChatModel(value: unknown): value is ChatModel {
  return value === 'qwen' || value === 'deepseek' || value === 'zhipu';
}

export interface ReferenceChunk {
  id: string;
  content: string;
  docId: string;
  chunkIndex: number;
  totalScore?: number;
  bm25Score?: number;
  cosineScore?: number;
  retrievalSource?: string;
  citationLabel?: string;
}

export interface ConversationAttachment {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  content: string;
  contentSource: 'parsed-content';
  truncated: boolean;
  createdAt: string;
  status?: 'uploading' | 'ready' | 'error';
  errorMessage?: string;
}

export type AguiEventType =
  | 'RUN_STARTED'
  | 'RUN_FINISHED'
  | 'RUN_ERROR'
  | 'TEXT_MESSAGE_START'
  | 'TEXT_MESSAGE_CONTENT'
  | 'TEXT_MESSAGE_END'
  | 'TOOL_CALL_START'
  | 'TOOL_CALL_ARGS'
  | 'TOOL_CALL_END'
  | 'STATE_DELTA'
  | 'CUSTOM';

export interface AguiEvent {
  type: AguiEventType;
  runId: string;
  timestamp: string;
  data?: Record<string, unknown>;
}

/* ───── 会话管理（聊天记录持久化） ───── */

export interface ConversationSummary {
  threadId: string;
  title: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationMessageSearchResult {
  threadId: string;
  title: string;
  messageIndex: number;
  role: 'human' | 'ai';
  createdAt: string;
  updatedAt: string;
  snippet: string;
}

export interface ConversationMessage {
  id?: string;
  role: 'human' | 'ai';
  content: string;
  createdAt: string;
  metadata?: Record<string, unknown>;
}

export interface ConversationDetail {
  threadId: string;
  title: string;
  messages: ConversationMessage[];
  createdAt: string;
  updatedAt: string;
}

/** 获取会话列表 */
export async function getConversations() {
  return authRequest<{ data: ConversationSummary[] }>(
    '/api/admin/qa-ops/conversations',
  );
}

export async function searchConversationMessages(
  query: string,
  limit = 20,
  signal?: AbortSignal,
) {
  return authRequest<{ data: ConversationMessageSearchResult[] }>(
    '/api/admin/qa-ops/conversations/messages/search',
    { params: { q: query, limit }, signal },
  );
}

/** 获取单个会话的消息 */
export async function getConversation(threadId: string) {
  return authRequest<{ data: ConversationDetail }>(
    `/api/admin/qa-ops/conversations/${threadId}`,
  );
}

export async function submitConversationBadCase(
  threadId: string,
  body: {
    errorType: string;
    comment?: string;
    correctedAnswer: string;
    includeInRegression: boolean;
    queryLogId?: string;
    messageId?: string;
    runId?: string;
  },
) {
  return authRequest(`/api/admin/qa-ops/conversations/${threadId}/bad-case`, {
    method: 'POST',
    data: body,
  });
}

/** 删除会话 */
export async function deleteConversation(threadId: string) {
  return authRequest<{ success: boolean }>(
    `/api/admin/qa-ops/conversations/${threadId}`,
    { method: 'DELETE' },
  );
}

/** 取消会话当前运行（与停止客户端传输互补） */
export async function cancelConversationRun(threadId: string) {
  return authRequest<{ data: { status?: string; runId?: string | null } }>(
    `/api/admin/qa-ops/conversations/${encodeURIComponent(threadId)}/cancel`,
    { method: 'POST' },
  );
}

export async function renameConversation(threadId: string, title: string) {
  return authRequest<{
    data: { threadId: string; title: string };
  }>(`/api/admin/qa-ops/conversations/${encodeURIComponent(threadId)}/title`, {
    method: 'PATCH',
    data: { title },
  });
}

export async function createArtifact(input: {
  threadId?: string;
  title: string;
  kind: ArtifactKind;
  sourceText: string;
  prompt?: string;
}) {
  return authRequest<{ data: GeneratedArtifact; available: boolean; error?: string }>(
    '/api/admin/qa-ops/artifacts',
    { method: 'POST', data: input },
  );
}

export async function getArtifacts(
  threadId?: string,
  signal?: AbortSignal,
) {
  return authRequest<{ data: GeneratedArtifact[]; available: boolean; error?: string }>(
    '/api/admin/qa-ops/artifacts',
    { params: threadId ? { threadId } : undefined, signal },
  );
}

export async function getArtifactDownloadBlob(
  id: string,
  signal?: AbortSignal,
) {
  const result = await authFetchBlob(
    `/api/admin/qa-ops/artifacts/${encodeURIComponent(id)}/download`,
    { signal, timeoutMs: 60_000 },
  );
  return result.blob;
}

export async function downloadArtifact(id: string, filename: string) {
  const url = URL.createObjectURL(await getArtifactDownloadBlob(id));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = Array.from(filename, (character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return character === '/' || character === String.fromCharCode(92) || codePoint <= 0x1f || codePoint === 0x7f
      ? '_'
      : character;
  }).join('').slice(0, 180) || 'artifact';
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export async function createArtifactShare(
  id: string,
  input: {
    visibility: 'internal' | 'external';
    expiresInHours?: number;
    maxDownloads?: number;
  },
) {
  return authRequest<{ data: ArtifactShare; available: boolean; error?: string }>(
    `/api/admin/qa-ops/artifacts/${encodeURIComponent(id)}/shares`,
    { method: 'POST', data: input },
  );
}

export async function getArtifactShares(id: string) {
  return authRequest<{
    data: ArtifactShare[];
    available: boolean;
    error?: string;
  }>(`/api/admin/qa-ops/artifacts/${encodeURIComponent(id)}/shares`);
}

export async function revokeArtifactShare(id: string, shareId: string) {
  return authRequest<{
    data: ArtifactShare;
    available: boolean;
    error?: string;
  }>(
    `/api/admin/qa-ops/artifacts/${encodeURIComponent(id)}/shares/${encodeURIComponent(shareId)}/revoke`,
    { method: 'POST', data: {} },
  );
}

export async function getQaRecords(params?: {
  current?: number;
  pageSize?: number;
  question?: string;
  mode?: string;
  feedback?: string;
}) {
  return authRequest<{ data: QaRecord[]; total: number }>(
    '/api/admin/qa-ops/records',
    { params },
  );
}

export async function getQaStats() {
  return authRequest<{
    data: {
      totalQa: number;
      avgConfidence: number;
      positiveRate: number;
      negativeRate: number;
    };
  }>('/api/admin/qa-ops/stats');
}

export async function updateQaFeedback(id: string, feedback: string) {
  return authRequest(`/api/admin/qa-ops/records/${id}/feedback`, {
    method: 'PATCH',
    data: { feedback },
  });
}

export async function getQaPlugins() {
  return authRequest<{ data: Array<{ key: string; displayName?: string; status: string; modes?: string[] }> }>(
    '/api/admin/qa-ops/plugins',
  );
}

export async function getQaRolePresets() {
  return authRequest<{ data: unknown }>('/api/admin/qa-ops/role-presets');
}

export async function streamAguiAnswer(
  query: string,
  mode: ChatMode,
  model: ChatModel,
  onEvent: (event: AguiEvent) => void,
  onError: (error: Error) => void,
  onClose: () => void,
  threadId?: string,
  rolePresetId?: string,
  pluginKeys?: string[],
  attachmentIds?: string[],
): Promise<AbortController> {
  const controller = new AbortController();
  const token = localStorage.getItem('access_token');
  let url = `/api/admin/qa-ops/agui/stream?query=${encodeURIComponent(query)}&mode=${mode}&model=${model}`;
  if (threadId) {
    url += `&threadId=${encodeURIComponent(threadId)}`;
  }
  if (rolePresetId) {
    url += `&rolePresetId=${encodeURIComponent(rolePresetId)}`;
  }
  if (pluginKeys?.length) {
    url += `&pluginKeys=${encodeURIComponent(pluginKeys.join(','))}`;
  }
  if (attachmentIds?.length) {
    url += `&attachmentIds=${encodeURIComponent(attachmentIds.join(','))}`;
  }

  (async () => {
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          Accept: 'text/event-stream',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal: controller.signal,
      });


      if (!response.ok) {
        const status = response.status;
        let message: string;
        if (status === 401) {
          message = '登录已过期或 token 无效，请重新登录。';
        } else if (status === 403) {
          message = '无权访问此功能，请联系管理员。';
        } else if (status === 502 || status === 503) {
          message = '后台服务暂不可用（502/503），请稍后重试。';
        } else {
          message = `请求失败（HTTP ${status}），请检查 admin-backend 是否正常启动。`;
        }
        onError(new Error(message));
        onClose();
        return;
      }

      const reader = response.body?.getReader();
      if (!reader) {
        onError(new Error('流式响应体不可读'));
        onClose();
        return;
      }

      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split(/\r?\n\r?\n/);
        buffer = parts.pop() ?? '';

        for (const part of parts) {
          if (handleSseFrame(part, onEvent)) {
            onClose();
            return;
          }
        }
      }

      if (buffer.trim() && handleSseFrame(buffer, onEvent)) {
        onClose();
        return;
      }

      onClose();
    } catch (error) {
      if (controller.signal.aborted) {
        onClose();
        return;
      }
      const errMsg =
        error instanceof TypeError && error.message.includes('fetch')
          ? '网络异常，无法连接到 admin-backend（fetch failed）。'
          : error instanceof Error
            ? error.message
            : '流式问答连接异常';
      onError(new Error(errMsg));
      onClose();
    }
  })();

  return controller;
}

export async function uploadConversationAttachment(file: File, threadId: string) {
  if (file.size > QA_ATTACHMENT_MAX_BYTES) {
    throw new Error('单个附件不能超过 10 MB');
  }
  const data = new FormData();
  data.append('file', file);
  data.append('threadId', threadId);
  return authRequest<{ data: ConversationAttachment; available: boolean }>(
    '/api/admin/qa-ops/attachments',
    { method: 'POST', data },
  );
}

export async function getConversationAttachments(
  threadId: string,
  signal?: AbortSignal,
) {
  return authRequest<{ data: ConversationAttachment[]; available: boolean }>(
    '/api/admin/qa-ops/attachments',
    { params: { threadId }, signal },
  );
}

export async function deleteConversationAttachment(
  attachmentId: string,
  threadId: string,
) {
  return authRequest<{ data: { deleted: boolean }; available: boolean }>(
    `/api/admin/qa-ops/attachments/${encodeURIComponent(attachmentId)}`,
    { method: 'DELETE', params: { threadId } },
  );
}

export async function deleteConversationAttachments(threadId: string) {
  return authRequest<{ data: { deleted: number }; available: boolean }>(
    '/api/admin/qa-ops/attachments',
    { method: 'DELETE', params: { threadId } },
  );
}

export async function createTtsWebSocket(text: string): Promise<WebSocket> {
  const configured = process.env.REACT_APP_RAG_WS_BASE_URL;
  const fallback =
    typeof window !== 'undefined' && window.location.protocol === 'https:'
      ? `wss://${window.location.hostname}:3000`
      : `ws://${typeof window !== 'undefined' ? window.location.hostname : 'localhost'}:3000`;
  const baseUrl = (configured || fallback).replace(/\/$/, '');
  const token = localStorage.getItem('access_token');
  if (!token) throw new Error('登录已过期，请重新登录');
  const ticketResponse = await fetch('/api/speech/tts-ticket', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!ticketResponse.ok) {
    throw new Error(`语音授权失败（HTTP ${ticketResponse.status}）`);
  }
  const ticketPayload = (await ticketResponse.json()) as {
    data?: { ticket?: string };
  };
  const ticket = ticketPayload.data?.ticket;
  if (!ticket) throw new Error('语音授权票据无效');
  const url = new URL(`${baseUrl}/api/v1/speech/tts/ws`);
  url.searchParams.set('text', text);
  url.searchParams.set('ticket', ticket);
  return new WebSocket(url.toString());
}

function handleSseFrame(
  frame: string,
  onEvent: (event: AguiEvent) => void,
): boolean {
  const data = frame
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trimStart())
    .join('\n');

  if (!data) return false;

  try {
    const aguiEvent = JSON.parse(data) as AguiEvent;
    onEvent(aguiEvent);
    return aguiEvent.type === 'RUN_FINISHED' || aguiEvent.type === 'RUN_ERROR';
  } catch {
    return false;
  }
}
