import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import type {
  ApiResponse,
  UploadResponse,
  DocumentItem,
  ChatResponse,
  ChatMode,
  AguiEvent,
  DebugResponse,
  LoginResponse,
  UserInfo,
  RolePresetCatalog,
} from './types';

const api = axios.create({
  baseURL: '/api/v1',
  timeout: 120000, // agentic 模式可能较慢
});

/**
 * 用户端 API 边界：普通 HTTP 请求在此统一带 JWT；流式 SSE 先换取一次性短票据，
 * URL 中不再携带长期 JWT，避免代理日志、浏览器历史或 Referer 泄露凭据。
 */
const API_BASE_URL = '/api/v1';
const ACCESS_TOKEN_KEY = 'token';
const REFRESH_TOKEN_KEY = 'refreshToken';

export function clearAuthTokens(): void {
  localStorage.removeItem(ACCESS_TOKEN_KEY);
  localStorage.removeItem(REFRESH_TOKEN_KEY);
}

function persistAuthTokens(accessToken: string, refreshToken: string): void {
  localStorage.setItem(ACCESS_TOKEN_KEY, accessToken);
  localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
}

api.interceptors.request.use((config) => {
  const token = localStorage.getItem(ACCESS_TOKEN_KEY);
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
}, (error) => {
  return Promise.reject(error);
});

let refreshPromise: Promise<string> | null = null;

async function refreshAccessToken(): Promise<string> {
  const refreshToken = localStorage.getItem(REFRESH_TOKEN_KEY);
  if (refreshToken == null) throw new Error('refresh token is missing');
  const response = await axios.post<ApiResponse<LoginResponse>>(
    `${API_BASE_URL}/auth/refresh`,
    { refreshToken },
  );
  const data = response.data.data;
  persistAuthTokens(data.accessToken, data.refreshToken);
  return data.accessToken;
}

type RetryableConfig = InternalAxiosRequestConfig & { _retry?: boolean };

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const config = error.config as RetryableConfig | undefined;
    const status = error.response?.status;
    const requestUrl = String(config?.url ?? '');
    if (status === 401 && config != null) {
      if (
        config._retry === true ||
        requestUrl.includes('/auth/login') ||
        requestUrl.includes('/auth/refresh') ||
        requestUrl.includes('/auth/logout')
      ) {
        return Promise.reject(error);
      }
      config._retry = true;
      try {
        refreshPromise ??= refreshAccessToken().finally(() => {
          refreshPromise = null;
        });
        const accessToken = await refreshPromise;
        config.headers = {
          ...(config.headers as Record<string, string> | undefined),
          Authorization: `Bearer ${accessToken}`,
        } as typeof config.headers;
        return api.request(config);
      } catch (refreshError) {
        clearAuthTokens();
        window.dispatchEvent(new CustomEvent('auth:logout'));
        return Promise.reject(refreshError);
      }
    }
    return Promise.reject(error);
  },
);

// 文档上传
export async function uploadDocument(file: File): Promise<UploadResponse> {
  const formData = new FormData();
  formData.append('file', file);
  const res = await api.post<ApiResponse<UploadResponse>>('/documents/upload', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return res.data.data;
}

// 文档列表
export async function listDocuments(): Promise<DocumentItem[]> {
  const res = await api.get<ApiResponse<DocumentItem[]>>('/documents');
  return res.data.data;
}

// 删除文档
export async function deleteDocument(docId: string): Promise<void> {
  await api.delete(`/documents/${docId}`);
}

// 聊天（非流式）
export async function getRolePresets(): Promise<RolePresetCatalog> {
  const res = await api.get<ApiResponse<RolePresetCatalog>>('/chat/role-presets');
  return res.data.data;
}

export async function chat(
  query: string,
  mode: ChatMode,
  rolePresetId: string,
  threadId?: string,
): Promise<ChatResponse> {
  const res = await api.post<ApiResponse<ChatResponse>>('/chat', {
    query,
    mode,
    rolePresetId,
    threadId,
  });
  return res.data.data;
}

async function issueStreamTicket(): Promise<string> {
  const res = await api.post<ApiResponse<{ ticket: string }>>('/auth/sse-ticket');
  return res.data.data.ticket;
}

// Debug chunks
export async function debugChunks(query: string): Promise<DebugResponse> {
  const res = await api.get<ApiResponse<DebugResponse>>('/debug/chunks', {
    params: { query },
  });
  return res.data.data;
}

/**
 * 标准 SSE 问答流。Simple 使用普通 POST；Auto／Agentic 使用流式事件，
 * 由调用方按事件类型更新临时回答和审计轨迹，而不是把未完成文本当最终答案。
 */
export function chatStream(
  query: string,
  mode: ChatMode,
  rolePresetId: string,
  onEvent: (event: { type: string; data: unknown }) => void,
  onError: (err: Error) => void,
  onClose: () => void,
): void {
  const roleParam = `&rolePresetId=${encodeURIComponent(rolePresetId)}`;
  void issueStreamTicket()
    .then((ticket) => {
      const url = `/api/v1/chat/stream?query=${encodeURIComponent(query)}&mode=${mode}${roleParam}&ticket=${encodeURIComponent(ticket)}`;
      const eventSource = new EventSource(url);

      eventSource.onmessage = (e) => {
        try {
          const event = JSON.parse(e.data);
          onEvent(event);
        } catch {
          // 忽略解析失败的事件
        }
      };

      eventSource.onerror = () => {
        onError(new Error('SSE connection error'));
        eventSource.close();
      };

      eventSource.addEventListener('close', () => {
        eventSource.close();
        onClose();
      });
    })
    .catch((error: unknown) => {
      onError(error instanceof Error ? error : new Error(String(error)));
    });
}

/**
 * AG-UI 协议流：RUN_FINISHED／RUN_ERROR 是唯一终态，收到后必须主动关闭连接，
 * 防止浏览器在服务端已完成后继续重连或重复追加 Token。
 */
export function aguiStream(
  query: string,
  mode: ChatMode,
  rolePresetId: string,
  onEvent: (event: AguiEvent) => void,
  onError: (err: Error) => void,
  onClose: () => void,
  threadId?: string,
): () => void {
  const roleParam = `&rolePresetId=${encodeURIComponent(rolePresetId)}`;
  let eventSource: EventSource | undefined;
  let disposed = false;
  let finished = false;

  void issueStreamTicket()
    .then((ticket) => {
      if (disposed) return;
      const threadParam = threadId ? `&threadId=${encodeURIComponent(threadId)}` : '';
      const url = `/api/v1/agui/stream?query=${encodeURIComponent(query)}&mode=${mode}${roleParam}${threadParam}&ticket=${encodeURIComponent(ticket)}`;
      eventSource = new EventSource(url);

      eventSource.onmessage = (e) => {
        try {
          const event = JSON.parse(e.data) as AguiEvent;
          onEvent(event);
          if (event.type === 'RUN_FINISHED' || event.type === 'RUN_ERROR') {
            finished = true;
            eventSource?.close();
            onClose();
          }
        } catch {
          // 忽略解析失败的事件
        }
      };

      eventSource.onerror = () => {
        if (finished) return;
        finished = true;
        onError(new Error('AG-UI SSE connection error'));
        eventSource?.close();
      };
    })
    .catch((error: unknown) => {
      if (disposed) return;
      onError(error instanceof Error ? error : new Error(String(error)));
    });

  return () => {
    disposed = true;
    eventSource?.close();
  };
}

// TTS SSE：接收 base64 音频块，完成后返回可播放 Blob
export function synthesizeSpeechStream(
  text: string,
  onChunk?: (receivedChunks: number) => void,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    void issueStreamTicket()
      .then((ticket) => {
        const url = `/api/v1/speech/tts/stream?text=${encodeURIComponent(text)}&ticket=${encodeURIComponent(ticket)}`;
        const eventSource = new EventSource(url);
        const chunks: ArrayBuffer[] = [];
        let contentType = 'audio/wav';
        let settled = false;

        const cleanup = () => {
          eventSource.close();
        };

        const settleReject = (error: Error) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(error);
        };

        const appendBase64Chunk = (base64: string) => {
          const binary = atob(base64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i += 1) {
            bytes[i] = binary.charCodeAt(i);
          }
          chunks.push(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
          onChunk?.(chunks.length);
        };

        eventSource.onmessage = (e) => {
          try {
            const event = JSON.parse(e.data) as {
              type: string;
              data?: {
                contentType?: string;
                chunk?: string;
                message?: string;
              };
            };

            if (event.type === 'meta' && event.data?.contentType) {
              contentType = event.data.contentType;
              return;
            }

            if (event.type === 'chunk' && event.data?.chunk) {
              appendBase64Chunk(event.data.chunk);
              return;
            }

            if (event.type === 'done') {
              if (settled) return;
              settled = true;
              cleanup();
              resolve(new Blob(chunks, { type: contentType }));
              return;
            }

            if (event.type === 'error') {
              settleReject(new Error(event.data?.message ?? 'TTS synthesis failed'));
            }
          } catch (err) {
            settleReject(err instanceof Error ? err : new Error(String(err)));
          }
        };

        eventSource.onerror = () => {
          settleReject(new Error('TTS SSE connection error'));
        };
      })
      .catch((error: unknown) => {
        reject(error instanceof Error ? error : new Error(String(error)));
      });
  });
}

// 认证：登录
export async function login(username: string, password: string): Promise<LoginResponse> {
  const res = await api.post<ApiResponse<LoginResponse>>('/auth/login', { username, password });
  persistAuthTokens(res.data.data.accessToken, res.data.data.refreshToken);
  return res.data.data;
}

export async function logout(): Promise<void> {
  const refreshToken = localStorage.getItem(REFRESH_TOKEN_KEY);
  try {
    if (refreshToken != null) {
      await api.post('/auth/logout', { refreshToken });
    }
  } finally {
    clearAuthTokens();
  }
}

// 认证：获取当前用户信息
export async function getProfile(): Promise<UserInfo> {
  const res = await api.get<ApiResponse<UserInfo>>('/auth/profile');
  return res.data.data;
}

export async function requestCollaboration<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    data?: unknown;
    params?: Record<string, string | number>;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  try {
    const response = await api.request<ApiResponse<T>>({
      url: `/collaboration/${path}`,
      ...options,
    });
    return response.data.data;
  } catch (error) {
    if (axios.isAxiosError<{ message?: unknown }>(error)) {
      const message = error.response?.data?.message;
      if (typeof message === 'string') throw new Error(message);
    }
    throw error;
  }
}

export async function downloadCollaborationFile(
  path: string,
  signal: AbortSignal,
  params?: Record<string, string | number>,
): Promise<void> {
  const response = await api.get<Blob>(`/collaboration/${path}/download`, {
    responseType: 'blob', signal, params,
  }).catch(async (error: unknown) => {
    if (axios.isAxiosError<Blob>(error) && error.response?.data instanceof Blob &&
        error.response.data.type.includes('application/json')) {
      const text = await error.response.data.text();
      let message: unknown;
      try { message = (JSON.parse(text) as { message?: unknown })?.message; } catch { /* Preserve the HTTP error. */ }
      if (typeof message === 'string') throw new Error(message);
    }
    throw error;
  });
  signal.throwIfAborted();
  const filename = /filename\*=UTF-8''([^;]+)/i.exec(String(response.headers['content-disposition']))?.[1];
  const name = filename ? decodeURIComponent(filename) : 'artifact';
  const url = URL.createObjectURL(response.data);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function startProjectWorkflow(
  input: { collaborationProjectId: string; projectId: string; brief: string; requestId: string },
): Promise<{ threadId: string; runId: string }> {
  try {
    const response = await api.post<ApiResponse<{ threadId: string; runId: string }>>('/workflows/production', input);
    return response.data.data;
  } catch (error) {
    if (axios.isAxiosError<{ message?: unknown }>(error) && typeof error.response?.data?.message === 'string') {
      throw new Error(error.response.data.message);
    }
    throw error;
  }
}

export interface WorkflowApprovalCheckpoint {
  runId: string;
  status: string;
  approvalCheckpoint: string | null;
  pendingApprovalRoles: string[];
}

export async function getWorkflowApproval(threadId: string, signal?: AbortSignal): Promise<WorkflowApprovalCheckpoint> {
  try {
    const response = await api.get<ApiResponse<WorkflowApprovalCheckpoint>>(
      `/workflows/production/${encodeURIComponent(threadId)}/approval`, { signal },
    );
    return response.data.data;
  } catch (error) {
    if (axios.isAxiosError<{ message?: unknown }>(error) && typeof error.response?.data?.message === 'string')
      throw new Error(error.response.data.message);
    throw error;
  }
}

export async function submitWorkflowAction(
  threadId: string,
  input: { approval: 'approved' | 'rejected'; approvalCheckpoint: string; feedback?: string } | { expectedRunId: string },
): Promise<void> {
  const action = 'approval' in input ? 'resume' : 'cancel';
  try {
    await api.post(`/workflows/production/${encodeURIComponent(threadId)}/${action}`, input);
  } catch (error) {
    if (axios.isAxiosError<{ message?: unknown }>(error) && typeof error.response?.data?.message === 'string')
      throw new Error(error.response.data.message);
    throw error;
  }
}

export function followGroupMessages<T>(
  path: string,
  after: string,
  onPage: (page: T) => void,
  onOpen: () => void,
  onDisconnect: (mayReconnect: boolean) => void,
): () => void {
  let closed = false;
  let events: EventSource | undefined;
  const stop = () => {
    closed = true;
    events?.close();
  };
  void issueStreamTicket().then((ticket) => {
    if (closed) return;
    const query = new URLSearchParams({ after, ticket });
    events = new EventSource(`${API_BASE_URL}/collaboration/${path}/messages/stream?${query}`);
    events.onopen = onOpen;
    const disconnect = () => {
      if (closed) return;
      stop();
      onDisconnect(true);
    };
    events.onerror = disconnect;
    events.addEventListener('closed', () => {
      if (closed) return;
      stop();
      onDisconnect(false);
    });
    events.addEventListener('messages', (event: MessageEvent<string>) => {
      if (closed) return;
      try {
        onPage(JSON.parse(event.data) as T);
      } catch {
        disconnect();
      }
    });
  }).catch((error: unknown) => {
    if (closed) return;
    const status = axios.isAxiosError(error) ? error.response?.status : undefined;
    onDisconnect(status === undefined || status === 429 || status >= 500);
  });
  return stop;
}
