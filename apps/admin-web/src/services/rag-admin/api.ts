import { request } from '@umijs/max';

const getToken = () => localStorage.getItem('access_token');
const getAuthHeaders = () => {
  const token = getToken();
  return { Authorization: token ? `Bearer ${token}` : '' };
};

export const authFetch = (url: string, init: RequestInit = {}) => {
  const headers = new Headers(init.headers);
  headers.set('Authorization', getAuthHeaders().Authorization);
  return fetch(url, { ...init, headers });
};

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
