import { request } from '@umijs/max';

const getToken = () => localStorage.getItem('access_token');
const getAuthHeaders = () => {
  const token = getToken();
  return { Authorization: token ? `Bearer ${token}` : '' };
};

export interface AuthFetchOptions extends RequestInit {
  /** Abort the request after this many milliseconds. */
  timeoutMs?: number;
}

export function composeAbortSignal(
  signals: Array<AbortSignal | undefined>,
  timeoutMs?: number,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const abort = () => {
    if (!controller.signal.aborted) controller.abort();
  };
  const cleanups: Array<() => void> = [];

  for (const signal of signals) {
    if (!signal) continue;
    if (signal.aborted) {
      abort();
      break;
    }
    signal.addEventListener('abort', abort, { once: true });
    cleanups.push(() => signal.removeEventListener('abort', abort));
  }

  if (typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0) {
    const timer = setTimeout(abort, timeoutMs);
    cleanups.push(() => clearTimeout(timer));
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      for (const dispose of cleanups) dispose();
    },
  };
}

export function parseContentDispositionFilename(
  header: string | null | undefined,
): string | undefined {
  if (!header) return undefined;
  const utf8 = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  if (utf8?.[1]) {
    const raw = utf8[1].trim().replace(/^"|"$/g, '');
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  const quoted = /filename\s*=\s*"((?:\\.|[^"\\])*)"/i.exec(header);
  if (quoted?.[1]) return quoted[1].replace(/\\"/g, '"');
  const plain = /filename\s*=\s*([^;]+)/i.exec(header);
  return plain?.[1]?.trim().replace(/^"|"$/g, '');
}

export const authFetch = (url: string, init: AuthFetchOptions = {}) => {
  const { timeoutMs, signal, headers: initHeaders, ...rest } = init;
  const headers = new Headers(initHeaders);
  headers.set('Authorization', getAuthHeaders().Authorization);
  const composed = composeAbortSignal([signal ?? undefined], timeoutMs);
  return fetch(url, { ...rest, headers, signal: composed.signal }).finally(
    composed.cleanup,
  );
};

export async function authFetchBlob(
  url: string,
  init: AuthFetchOptions = {},
): Promise<{ blob: Blob; filename?: string; contentType?: string }> {
  const response = await authFetch(url, init);
  if (!response.ok) {
    let detail = '';
    try {
      detail = (await response.text()).slice(0, 240);
    } catch {
      detail = '';
    }
    throw new Error(
      detail
        ? `下载失败（HTTP ${response.status}）：${detail}`
        : `下载失败（HTTP ${response.status}）`,
    );
  }

  const contentType = response.headers.get('Content-Type') ?? undefined;
  if (contentType?.toLowerCase().includes('application/json')) {
    const body = (await response.text()).slice(0, 240);
    throw new Error(
      body
        ? `下载响应不是文件：${body}`
        : '下载响应不是文件（Content-Type: application/json）',
    );
  }

  const blob = await response.blob();
  return {
    blob,
    filename: parseContentDispositionFilename(
      response.headers.get('Content-Disposition'),
    ),
    contentType,
  };
}

export const authRequest = <T = any>(
  url: string,
  options?: {
    method?: string;
    data?: any;
    params?: any;
    headers?: Record<string, string>;
    signal?: AbortSignal;
  },
): Promise<T> => {
  const isFormData = typeof FormData !== 'undefined' && options?.data instanceof FormData;
  return request<T>(url, {
    ...options,
    headers: {
      ...getAuthHeaders(),
      ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
      ...options?.headers,
    },
  });
};
