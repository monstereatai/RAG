import type { Context } from '@deepseek-ai/cordis';
import { credentialRef } from '@deepseek-ai/dsh-credentials';

export interface AgentOpsApiClientConfig {
  apiBaseUrl: string;
  tokenRef: string;
  timeoutMs: number;
}

export class AgentOpsApiClient {
  constructor(
    private readonly context: Context,
    private readonly config: AgentOpsApiClientConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  get<T = unknown>(path: string, signal?: AbortSignal): Promise<T> {
    return this.request(path, { method: 'GET', signal }) as Promise<T>;
  }

  post<T = unknown>(
    path: string,
    body?: unknown,
    signal?: AbortSignal,
    timeoutMs?: number,
  ): Promise<T> {
    return this.request(path, { method: 'POST', body, signal, timeoutMs }) as Promise<T>;
  }

  private async request(
    path: string,
    input: { method: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal; timeoutMs?: number },
  ): Promise<unknown> {
    const credential = await this.context.credentials.resolve(
      credentialRef(this.config.tokenRef),
    );
    if (!credential) {
      throw new Error(
        `DeepSeek Harness credential ${this.config.tokenRef} is not configured.`,
      );
    }

    const baseUrl = `${this.config.apiBaseUrl.replace(/\/+$/, '')}/`;
    const url = new URL(path.replace(/^\/+/, ''), baseUrl);
    const timeout = new AbortController();
    const timeoutHandle = setTimeout(
      () => timeout.abort(new Error('Admin API request timed out')),
      input.timeoutMs ?? this.config.timeoutMs,
    );
    const signal = input.signal
      ? AbortSignal.any([input.signal, timeout.signal])
      : timeout.signal;

    try {
      const response = await this.fetchImpl(url, {
        method: input.method,
        headers: {
          Authorization: `Bearer ${credential.value}`,
          Accept: 'application/json',
          ...(input.body === undefined
            ? {}
            : { 'Content-Type': 'application/json' }),
        },
        ...(input.body === undefined
          ? {}
          : { body: JSON.stringify(input.body) }),
        signal,
      });
      const text = await response.text();
      let payload: unknown = text;
      if (text) {
        try {
          payload = JSON.parse(text) as unknown;
        } catch {
          payload = text;
        }
      }
      if (!response.ok) {
        throw new Error(
          `Admin API request failed (${response.status}): ${
            typeof payload === 'string' ? payload.slice(0, 500) : JSON.stringify(payload)
          }`,
        );
      }
      return payload;
    } finally {
      clearTimeout(timeoutHandle);
    }
  }
}
