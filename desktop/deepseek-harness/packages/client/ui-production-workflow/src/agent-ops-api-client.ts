import type { Context } from '@deepseek-ai/cordis'
import { credentialRef, type CredentialRef } from '@deepseek-ai/dsh-credentials'
import type { Config } from './agent-ops-config.ts'

export class AgentOpsApiClient {
  private readonly accessTokenRef: CredentialRef
  private readonly refreshTokenRef: CredentialRef
  private refreshInFlight: Promise<boolean> | undefined
  private developmentLoginInFlight: Promise<boolean> | undefined
  private authGeneration = 0
  private signedOut = false
  private authSession = new AbortController()
  private credentialWrite = Promise.resolve()

  constructor(
    private readonly context: Context,
    private readonly config: Config,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly authProtocol: 'admin' | 'rag' = 'admin',
    private readonly developmentAutoLogin = false,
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

  async *streamSse(
    path: string,
    query: Readonly<Record<string, string>>,
    signal: AbortSignal,
  ): AsyncIterable<ServerSentEvent> {
    if (this.authProtocol !== 'rag') throw new Error('E_AGENT_OPS_SSE_REQUIRES_RAG_AUTH')
    const session = this.authSession.signal
    let retryAfterRefresh = true
    while (true) {
      signal.throwIfAborted()
      session.throwIfAborted()
      const accessToken = await this.accessTokenForRequest()
      session.throwIfAborted()
      signal.throwIfAborted()
      const baseUrl = `${this.config.apiBaseUrl.replace(/\/+$/, '')}/`
      const base = new URL(baseUrl)
      const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)
      if (base.username || base.password || (base.protocol !== 'https:' && !(base.protocol === 'http:' && loopback))) {
        throw new Error('企业协作接口需要 HTTPS 或本机开发地址')
      }
      const url = new URL(path.replace(/^\/+/, ''), baseUrl)
      for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)
      const idle = new AbortController()
      const request = AbortSignal.any([signal, session, idle.signal])
      // RAG sends a heartbeat every 2.5s. Only complete events renew the deadline.
      const deadline = setTimeout(() => { idle.abort(new Error('E_AGENT_OPS_SSE_TIMEOUT')) }, this.config.timeoutMs)
      try {
        const response = await this.fetchImpl(url, {
          method: 'GET',
          headers: { Authorization: `Bearer ${accessToken}`, Accept: 'text/event-stream' },
          redirect: 'error',
          signal: request,
        })
        request.throwIfAborted()
        if (!response.ok || response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'text/event-stream' || !response.body) {
          clearTimeout(deadline)
          await response.body?.cancel().catch(() => undefined)
          request.throwIfAborted()
          if (response.status === 401 && retryAfterRefresh) {
            const recovered = await this.refreshAccessToken() || await this.developmentLogin()
            if (recovered) {
              retryAfterRefresh = false
              continue
            }
          }
          if (!response.ok) throw new Error(`E_AGENT_OPS_HTTP_${response.status}`)
          throw new Error('E_AGENT_OPS_INVALID_SSE_RESPONSE')
        }
        deadline.refresh()
        yield { type: 'open', data: '' }
        for await (const event of readServerSentEvents(response.body)) {
          request.throwIfAborted()
          deadline.refresh()
          yield event
        }
        return
      } catch (error) {
        request.throwIfAborted()
        throw error
      } finally {
        clearTimeout(deadline)
        idle.abort()
      }
    }
  }

  async session(): Promise<{ configured: boolean }> {
    if (this.signedOut) return { configured: false }
    const generation = this.authGeneration
    const accessToken = await this.context.credentials.resolve(this.accessTokenRef)
    if (generation !== this.authGeneration) return { configured: false }
    if (accessToken && !isExpiring(accessToken.value)) return { configured: true }
    if (await this.refreshAccessToken()) return { configured: true }
    return { configured: await this.developmentLogin() }
  }

  private changeSession(): number {
    this.authSession.abort(new Error('E_AGENT_OPS_SESSION_CHANGED'))
    this.authSession = new AbortController()
    return ++this.authGeneration
  }

  async login(username: string, password: string): Promise<void> {
    const generation = this.changeSession()
    await this.authenticate(username, password, generation)
    if (generation === this.authGeneration) this.signedOut = false
  }

  private async authenticate(username: string, password: string, generation: number): Promise<void> {
    const result = await this.request('auth/login', {
      method: 'POST',
      body: { username, password },
    }, false)
    await this.saveTokens(result, generation)
  }

  async logout(): Promise<void> {
    this.signedOut = true
    await this.clearCredentials(this.changeSession())
  }

  private async clearCredentials(generation: number): Promise<void> {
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
    const session = authenticated ? this.authSession.signal : undefined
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
    const timeoutHandle = setTimeout(() => { timeout.abort(new Error('E_AGENT_OPS_TIMEOUT')) }, timeoutMs)
    const signals = [timeout.signal]
    if (input.signal) signals.push(input.signal)
    if (session) signals.push(session)
    const signal = AbortSignal.any(signals)


    try {
      signal.throwIfAborted()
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
      signal.throwIfAborted()
      if (response.ok && input.readResponse) {
        const result = await input.readResponse(response)
        signal.throwIfAborted()
        return result
      }
      const text = await response.text()
      signal.throwIfAborted()
      let payload: unknown = text
      if (text) {
        try { payload = JSON.parse(text) as unknown } catch { payload = text }
      }
      // Admin's PermissionGuard also uses 401 for an authenticated user missing a role.
      if (authenticated && this.authProtocol === 'admin' && (response.status === 403 || (
        response.status === 401 && typeof payload === 'object'
        && payload !== null && 'message' in payload && payload.message === '您没有访问该接口的权限'
      ))) throw new Error('E_AGENT_OPS_FORBIDDEN')
      if (response.status === 401 && authenticated && retryAfterRefresh) {
        const recovered = await this.refreshAccessToken() || await this.developmentLogin()
        signal.throwIfAborted()
        if (recovered) return await this.request(path, input, authenticated, false, timeoutMs)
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
    if (this.signedOut) throw new Error('E_AGENT_OPS_SESSION_MISSING')
    const session = this.authSession.signal
    const token = await this.context.credentials.resolve(this.accessTokenRef)
    session.throwIfAborted()
    if (token && !isExpiring(token.value)) return token.value
    if (await this.refreshAccessToken()) {
      const refreshed = await this.context.credentials.resolve(this.accessTokenRef)
      if (refreshed) return refreshed.value
    }
    if (await this.developmentLogin()) {
      const authenticated = await this.context.credentials.resolve(this.accessTokenRef)
      if (authenticated) return authenticated.value
    }
    throw new Error('E_AGENT_OPS_SESSION_MISSING')
  }

  private developmentLogin(): Promise<boolean> {
    if (this.signedOut || !this.developmentAutoLogin
      || !this.config.developmentUsernameRef
      || !this.config.developmentPasswordRef) return Promise.resolve(false)
    this.developmentLoginInFlight ??= this.performDevelopmentLogin(this.config.developmentUsernameRef, this.config.developmentPasswordRef)
      .finally(() => { this.developmentLoginInFlight = undefined })
    return this.developmentLoginInFlight
  }

  private async performDevelopmentLogin(usernameRef: string, passwordRef: string): Promise<boolean> {
    const generation = this.authGeneration
    try {
      const [username, password] = await Promise.all([
        this.context.credentials.resolve(credentialRef(usernameRef)),
        this.context.credentials.resolve(credentialRef(passwordRef)),
      ])
      if (!username || !password
        || username.source !== 'file' || password.source !== 'file'
        || username.value === '' || password.value === '') return false
      if (generation !== this.authGeneration) return false
      await this.authenticate(username.value, password.value, generation)
      return this.authGeneration === generation
    } catch {
      return false
    }
  }

  private refreshAccessToken(): Promise<boolean> {
    this.refreshInFlight ??= this.performRefresh().finally(() => { this.refreshInFlight = undefined })
    return this.refreshInFlight
  }

  private async performRefresh(): Promise<boolean> {
    const generation = this.authGeneration
    const refreshToken = await this.context.credentials.resolve(this.refreshTokenRef)
    if (!refreshToken || generation !== this.authGeneration) return false
    try {
      const response = this.authProtocol === 'rag'
        ? await this.request('auth/refresh', { method: 'POST', body: { refreshToken: refreshToken.value } }, false)
        : await this.request('auth/refresh', { method: 'POST', body: { refresh_token: refreshToken.value } }, false)
      await this.saveTokens(response, generation)
      return this.authGeneration === generation
    } catch (cause) {
      if (this.authGeneration !== generation) return false
      if (!(cause instanceof Error) || cause.message !== 'E_AGENT_OPS_SESSION_EXPIRED') {
        throw new Error('E_AGENT_OPS_SESSION_UNAVAILABLE')
      }
      await this.clearCredentials(this.changeSession())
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

interface ServerSentEvent {
  type: string
  data: string
  id?: string
}

async function* readServerSentEvents(body: ReadableStream<Uint8Array>): AsyncIterable<ServerSentEvent> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let complete = false
  try {
    while (true) {
      const { done, value } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      let boundary = /\r\n\r\n|\n\n|\r\r/.exec(buffer)
      while (boundary !== null) {
        const frame = parseServerSentEvent(buffer.slice(0, boundary.index))
        buffer = buffer.slice(boundary.index + boundary[0].length)
        if (frame !== undefined) yield frame
        boundary = /\r\n\r\n|\n\n|\r\r/.exec(buffer)
      }
      if (done) {
        complete = true
        break
      }
    }
    buffer += decoder.decode()
    const finalFrame = parseServerSentEvent(buffer)
    if (finalFrame !== undefined) yield finalFrame
  } finally {
    if (!complete) await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

function parseServerSentEvent(frame: string): ServerSentEvent | undefined {
  let type = 'message'
  let id: string | undefined
  const data: string[] = []
  for (const line of frame.split(/\r\n|\n|\r/)) {
    if (!line || line.startsWith(':')) continue
    const separator = line.indexOf(':')
    const field = separator < 0 ? line : line.slice(0, separator)
    const value = separator < 0 ? '' : line.slice(separator + 1).replace(/^ /, '')
    if (field === 'event') type = value
    else if (field === 'data') data.push(value)
    else if (field === 'id' && !value.includes('\0')) id = value
  }
  return data.length === 0 ? undefined : { type, data: data.join('\n'), ...(id === undefined ? {} : { id }) }
}
