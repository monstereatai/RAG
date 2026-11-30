import type { Context } from '@deepseek-ai/cordis'
import { credentialRef, type CredentialRef } from '@deepseek-ai/dsh-credentials'
import type { Config } from './agent-ops-config.ts'

export class AgentOpsApiClient {
  private readonly accessTokenRef: CredentialRef
  private readonly refreshTokenRef: CredentialRef
  private refreshInFlight: Promise<boolean> | undefined
  private authGeneration = 0
  private credentialWrite = Promise.resolve()

  constructor(
    private readonly context: Context,
    private readonly config: Config,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly authProtocol: 'admin' | 'rag' = 'admin',
  ) {
    this.accessTokenRef = credentialRef(config.accessTokenRef)
    this.refreshTokenRef = credentialRef(config.refreshTokenRef)
  }

  get<T = unknown>(path: string, signal?: AbortSignal): Promise<T> {
    return this.request(path, { method: 'GET', ...(signal === undefined ? {} : { signal }) }) as Promise<T>
  }

  download(path: string, signal: AbortSignal): Promise<{ filename: string; base64: string }> {
    return this.request(path, {
      method: 'GET',
      signal,
      readResponse: async (response) => {
        const name = /filename\*=UTF-8''([^;]+)/i.exec(response.headers.get('content-disposition') ?? '')?.[1]
        return {
          filename: name ? decodeURIComponent(name) : 'artifact',
          base64: Buffer.from(await response.arrayBuffer()).toString('base64'),
        }
      },
    }) as Promise<{ filename: string; base64: string }>
  }

  post<T = unknown>(path: string, body?: unknown, signal?: AbortSignal, timeoutMs = this.config.timeoutMs): Promise<T> {
    return this.request(
      path,
      { method: 'POST', body, ...(signal === undefined ? {} : { signal }) },
      true,
      true,
      timeoutMs,
    ) as Promise<T>
  }

  put<T = unknown>(path: string, body: unknown, signal: AbortSignal): Promise<T> {
    return this.request(path, { method: 'PUT', body, signal }) as Promise<T>
  }

  patch<T = unknown>(path: string, body: unknown, signal: AbortSignal, timeoutMs = this.config.timeoutMs): Promise<T> {
    return this.request(path, { method: 'PATCH', body, signal }, true, true, timeoutMs) as Promise<T>
  }

  delete<T = unknown>(path: string, signal: AbortSignal): Promise<T> {
    return this.request(path, { method: 'DELETE', signal }) as Promise<T>
  }

  async session(): Promise<{ configured: boolean }> {
    const accessToken = await this.context.credentials.resolve(this.accessTokenRef)
    if (accessToken && !isExpiring(accessToken.value)) return { configured: true }
    return { configured: await this.refreshAccessToken() }
  }

  async login(username: string, password: string): Promise<void> {
    const generation = ++this.authGeneration
    const result = await this.request('auth/login', {
      method: 'POST',
      body: { username, password },
    }, false)
    await this.saveTokens(result, generation)
  }

  async logout(): Promise<void> {
    const generation = ++this.authGeneration
    await this.writeCredentials(generation, async () => {
      await Promise.all([
        this.context.credentials.unset(this.accessTokenRef),
        this.context.credentials.unset(this.refreshTokenRef),
      ])
    })
  }

  private async request(
    path: string,
    input: { method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: unknown; signal?: AbortSignal; readResponse?: (response: Response) => Promise<unknown> },
    authenticated = true,
    retryAfterRefresh = true,
    timeoutMs = this.config.timeoutMs,
  ): Promise<unknown> {
    const accessToken = authenticated ? await this.accessTokenForRequest() : undefined

    const baseUrl = `${this.config.apiBaseUrl.replace(/\/+$/, '')}/`
    if (this.authProtocol === 'rag') {
      const base = new URL(baseUrl)
      const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)
      if (base.username || base.password || (base.protocol !== 'https:' && !(base.protocol === 'http:' && loopback))) {
        throw new Error('企业协作接口需要 HTTPS 或本机开发地址')
      }
    }
    const url = new URL(path.replace(/^\/+/, ''), baseUrl)
    const timeout = new AbortController()
    const timeoutHandle = setTimeout(() => timeout.abort(new Error('E_AGENT_OPS_TIMEOUT')), timeoutMs)
    const signal = input.signal === undefined ? timeout.signal : AbortSignal.any([input.signal, timeout.signal])

    try {
      const response = await this.fetchImpl(url, {
        method: input.method,
        headers: {
          ...(accessToken === undefined ? {} : { Authorization: `Bearer ${accessToken}` }),
          Accept: input.readResponse ? 'application/octet-stream' : 'application/json',
          ...(input.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) }),
        ...(this.authProtocol === 'rag' ? { redirect: 'error' as const } : {}),
        signal,
      })
      if (response.ok && input.readResponse) return await input.readResponse(response)
      const text = await response.text()
      let payload: unknown = text
      if (text) {
        try { payload = JSON.parse(text) as unknown } catch { payload = text }
      }
      if (response.status === 401 && authenticated && retryAfterRefresh && await this.refreshAccessToken()) {
        return this.request(path, input, authenticated, false, timeoutMs)
      }
      if (!response.ok) {
        const errorCode = response.status === 401
          ? 'E_AGENT_OPS_SESSION_EXPIRED'
          : `E_AGENT_OPS_HTTP_${response.status}:${typeof payload === 'string' ? payload.slice(0, 500) : JSON.stringify(payload)}`
        throw new Error(errorCode)
      }
      return unwrapAdminEnvelope(payload)
    } finally {
      clearTimeout(timeoutHandle)
    }
  }

  private async accessTokenForRequest(): Promise<string> {
    const token = await this.context.credentials.resolve(this.accessTokenRef)
    if (token && !isExpiring(token.value)) return token.value
    if (await this.refreshAccessToken()) {
      const refreshed = await this.context.credentials.resolve(this.accessTokenRef)
      if (refreshed) return refreshed.value
    }
    throw new Error('E_AGENT_OPS_SESSION_MISSING')
  }

  private refreshAccessToken(): Promise<boolean> {
    this.refreshInFlight ??= this.performRefresh().finally(() => { this.refreshInFlight = undefined })
    return this.refreshInFlight
  }

  private async performRefresh(): Promise<boolean> {
    const generation = this.authGeneration
    const refreshToken = await this.context.credentials.resolve(this.refreshTokenRef)
    if (!refreshToken) return false
    try {
      const response = this.authProtocol === 'rag'
        ? await this.request('auth/refresh', { method: 'POST', body: { refreshToken: refreshToken.value } }, false)
        : await this.request(`auth/refresh?refresh_token=${encodeURIComponent(refreshToken.value)}`, { method: 'GET' }, false)
      await this.saveTokens(response, generation)
      return this.authGeneration === generation
    } catch {
      if (this.authGeneration === generation) await this.logout()
      return false
    }
  }

  private async saveTokens(payload: unknown, generation: number): Promise<void> {
    if (!payload || typeof payload !== 'object') throw new Error('E_AGENT_OPS_INVALID_AUTH_RESPONSE')
    const result = payload as Record<string, unknown>
    const access = this.authProtocol === 'rag' ? result.accessToken : result.access_token
    const refresh = this.authProtocol === 'rag' ? result.refreshToken : result.refresh_token
    if (typeof access !== 'string' || typeof refresh !== 'string') {
      throw new Error('E_AGENT_OPS_INVALID_AUTH_RESPONSE')
    }
    await this.writeCredentials(generation, async () => {
      await Promise.all([
        this.context.credentials.set(this.accessTokenRef, access),
        this.context.credentials.set(this.refreshTokenRef, refresh),
      ])
    })
  }

  private writeCredentials(generation: number, write: () => Promise<void>): Promise<void> {
    const next = this.credentialWrite.catch(() => undefined).then(async () => {
      if (generation === this.authGeneration) await write()
    })
    this.credentialWrite = next
    return next
  }
}

function unwrapAdminEnvelope(payload: unknown): unknown {
  let value = payload
  for (let depth = 0; depth < 3; depth += 1) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    const envelope = value as Record<string, unknown>

    if (typeof envelope.available === 'boolean' && 'status' in envelope && 'data' in envelope) {
      if (!envelope.available) {
        const status = typeof envelope.status === 'number' ? envelope.status : 502
        const details = typeof envelope.error === 'string' ? envelope.error : JSON.stringify(envelope.error ?? value)
        throw new Error(`E_AGENT_OPS_HTTP_${status}:${details}`)
      }
      value = envelope.data
      continue
    }

    if (typeof envelope.code === 'number'
      && typeof envelope.message === 'string'
      && 'data' in envelope) {
      if (envelope.code >= 400) {
        throw new Error(`E_AGENT_OPS_HTTP_${envelope.code}:${envelope.message}`)
      }
      value = envelope.data
      continue
    }

    return value
  }
  return value
}

function isExpiring(token: string): boolean {
  const segment = token.split('.')[1]
  if (!segment) return true
  try {
    const payload = JSON.parse(globalThis.atob(segment.replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: unknown }
    return typeof payload.exp !== 'number' || payload.exp * 1000 <= Date.now() + 30_000
  } catch {
    return true
  }
}
