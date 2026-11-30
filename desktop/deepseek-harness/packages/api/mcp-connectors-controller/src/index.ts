/** Desktop-only MCP connector management and live connection ownership. */

import { Context, Service, type Fiber, type Volatile, type VolatileSnapshot } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import * as McpClient from '@deepseek-ai/dsh-mcp-client'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-typert-protocol'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import z from '@deepseek-ai/schemastery'
import type { McpConnectorInfo, McpConnectorTool } from './types.ts'

export type { McpConnectorInfo, McpConnectorTool } from './types.ts'

/** One Streamable HTTP connector saved in the Desktop profile. */
export interface McpConnectorConfig {
  /** Stable lower-case id used to name the MCP tool namespace. */
  readonly id: string
  /** User-facing connector name. */
  readonly name: string
  /** MCP Streamable HTTP endpoint. */
  readonly url: string
  /** Whether the Host should resolve a stored Bearer token before connecting. */
  readonly requiresBearer: boolean
  /** Whether the connector should start with the Desktop Host. */
  readonly enabled: boolean
}

type ConnectorSnapshot = VolatileSnapshot<McpConnectorConfig>

/** Host configuration for the profile's connector manager entry. */
export interface Config {
  /** Connector definitions, edited through the Desktop connector page. */
  connectors: Volatile<McpConnectorConfig[]>
}

/** Credential reference owned by one connector id. */
export function connectorCredentialRef(id: string): string {
  const encoded = id.replaceAll('_', '_U').replaceAll('-', '_H').toUpperCase()
  return `DSH_MCP_${encoded}_TOKEN`
}

const CONNECTOR_ID = /^[a-z0-9][a-z0-9_-]{0,31}$/
const MAX_CONNECTORS = 32
const MAX_TOOL_DESCRIPTION_CHARS = 500

const ConnectorSchema: z<McpConnectorConfig> = z.object({
  id: z.string().required().pattern(CONNECTOR_ID),
  name: z.string().required().min(1).max(80),
  url: z.string().required().max(2048),
  requiresBearer: z.boolean().default(false),
  enabled: z.boolean().default(true),
})

/** Profile configuration schema. */
export const ConfigSchema: z<Config> = z.object({
  connectors: z.array(ConnectorSchema).max(MAX_CONNECTORS).default([]).volatile(),
}) as z<Config>

interface LiveConnector {
  readonly config: ConnectorSnapshot
  readonly fiber: Fiber
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Host Remote service that owns configured Desktop MCP connectors. */
    mcpConnectorController: McpConnectorController
  }
}

/** Authenticated Remote service and connection owner for Desktop MCP connectors. */
export class McpConnectorController extends TypertRemoteService {
  static inject = ['credentials', 'tools']
  static Config = ConfigSchema

  private readonly live = new Map<string, LiveConnector>()
  private operations: Promise<void> = Promise.resolve()
  private disposed = false

  /** @param ctx - Host context with the Desktop credential and tool services. */
  constructor(private readonly owner: Context, readonly config: Config) {
    super(owner, 'mcpConnectorController', { namespace: 'mcpConnectors' })
    owner.on('loader/volatile-update', (paths) => {
      if (!paths.some(path => path[0] === 'connectors')) return
      void this.enqueue(() => this.reconcile()).catch(() => {
        owner.logger.warn('mcp-connectors: configuration update could not be applied')
      })
    })
    owner.effect(() => () => this.dispose(), 'mcp-connectors: connections')
  }

  protected async [Service.init](): Promise<void> {
    this.validateConfig()
    await this.enqueue(() => this.reconcile())
  }

  /** List connector configuration, live status, credential presence, and tool names. */
  @Remote
  async list(): Promise<McpConnectorInfo[]> {
    return Promise.all(this.config.connectors.get().map(connector => this.project(connector)))
  }

  /** Reconnect one enabled connector after its credential changed. */
  @Remote
  async reconnect(id: string): Promise<McpConnectorInfo> {
    const connector = this.config.connectors.get().find(candidate => candidate.id === id)
    if (connector === undefined) throw new RemoteError('gateway/bad-request', 'unknown MCP connector id', {})
    return this.enqueue(async () => {
      await this.stop(id)
      if (connector.enabled) await this.start(connector)
      return this.project(connector)
    })
  }

  private validateConfig(): void {
    validateConnectorDefinitions(this.config.connectors.get())
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.operations.then(operation)
    this.operations = result.then(() => undefined, () => undefined)
    return result
  }

  private async reconcile(): Promise<void> {
    if (this.disposed) return
    const connectors = this.config.connectors.get()
    try {
      validateConnectorDefinitions(connectors)
    } catch {
      await Promise.all([...this.live.keys()].map(id => this.stop(id)))
      this.owner.logger.warn('mcp-connectors: invalid configuration; all connector sessions were stopped')
      return
    }

    const desired = new Map(connectors.filter(connector => connector.enabled).map(connector => [connector.id, connector]))
    for (const [id, live] of this.live) {
      const next = desired.get(id)
      if (next === undefined || !sameConnectorConfig(live.config, next)) await this.stop(id)
    }
    await Promise.all([...desired.values()].map(connector => this.start(connector)))
  }

  private async start(connector: ConnectorSnapshot): Promise<void> {
    if (this.isDisposed() || this.live.has(connector.id)) return
    const ref = credentialRef(connectorCredentialRef(connector.id))
    let headers: Record<string, string> = {}
    if (connector.requiresBearer) {
      const stored = await this.owner.credentials.resolve(ref)
      if (this.isDisposed() || stored === undefined) return
      headers = { Authorization: `Bearer ${stored.value}` }
    }
    if (this.isDisposed()) return
    const fiber = this.owner.plugin(McpClient, {
      transport: 'streamable-http',
      serverName: connector.id,
      url: connector.url,
      headers,
      failOnStartupError: false,
    })
    this.live.set(connector.id, { config: connector, fiber })
    try {
      await fiber.await()
    } catch (error) {
      this.live.delete(connector.id)
      await fiber.dispose()
      this.owner.logger.error('mcp-connectors(%s): connector failed to load', connector.id)
      if (error instanceof Error) throw new Error(`mcp-connectors(${connector.id}): connector failed to load`, { cause: error })
      throw new Error(`mcp-connectors(${connector.id}): connector failed to load`)
    }
  }

  private async stop(id: string): Promise<void> {
    const live = this.live.get(id)
    if (live === undefined) return
    this.live.delete(id)
    await live.fiber.dispose()
  }

  private isDisposed(): boolean {
    return this.disposed
  }

  private async project(connector: McpConnectorConfig): Promise<McpConnectorInfo> {
    const ref = connectorCredentialRef(connector.id)
    const credential = await this.owner.credentials.describe(credentialRef(ref))
    const live = this.live.get(connector.id)
    const connection = live?.fiber.ctx.mcpConnection.snapshot()
    const tools = this.owner.tools.definitions()
      .filter(tool => tool.name.startsWith(`mcp__${connector.id}__`))
      .map((tool): McpConnectorTool => ({
        name: tool.name,
        description: tool.description.slice(0, MAX_TOOL_DESCRIPTION_CHARS),
      }))
    return {
      id: connector.id,
      name: connector.name,
      url: connector.url,
      enabled: connector.enabled,
      requiresBearer: connector.requiresBearer,
      credentialRef: ref,
      credentialConfigured: credential.configured,
      credentialWritable: credential.writable,
      state: !connector.enabled ? 'disabled'
        : connector.requiresBearer && !credential.configured ? 'needs-credentials'
          : connection?.state ?? 'disconnected',
      attempts: connection?.attempts ?? 0,
      tools,
    }
  }

  private async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    await this.enqueue(async () => {
      await Promise.all([...this.live.keys()].map(id => this.stop(id)))
    })
  }
}

function sameConnectorConfig(a: ConnectorSnapshot, b: ConnectorSnapshot): boolean {
  return a.id === b.id && a.name === b.name && a.url === b.url
    && a.requiresBearer === b.requiresBearer && a.enabled === b.enabled
}

/** Reject duplicate namespaces and endpoints that would send credentials over an unsafe transport. */
export function validateConnectorDefinitions(connectors: readonly McpConnectorConfig[]): void {
  const seen = new Set<string>()
  for (const connector of connectors) {
    if (seen.has(connector.id)) throw new Error('mcp-connectors: duplicate connector id "' + connector.id + '"')
    seen.add(connector.id)
    const endpoint = parseEndpoint(connector.url)
    if (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && isLoopback(endpoint.hostname))) {
      throw new Error('mcp-connectors(' + connector.id + '): use HTTPS for remote endpoints; HTTP is allowed only on loopback')
    }
  }
}

/** Parse a URL without accepting userinfo, query tokens, or fragments in profile configuration. */
function parseEndpoint(value: string): URL {
  let endpoint: URL
  try {
    endpoint = new URL(value)
  } catch (error) {
    throw new Error('mcp-connectors: endpoint must be an absolute HTTP(S) URL', { cause: error })
  }
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new Error('mcp-connectors: endpoint must be HTTP(S) without URL credentials, query, or fragment')
  }
  return endpoint
}

/** Whether a plain HTTP endpoint remains on the local machine. */
function isLoopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
}

export default McpConnectorController
