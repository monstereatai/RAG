/** Values returned to the connector settings page. */
export interface McpConnectorTool {
  /** Stable model-facing MCP tool name. */
  readonly name: string
  /** Server-published summary, when present. */
  readonly description?: string
}

/** A connector's profile configuration and display-safe runtime state. */
export interface McpConnectorInfo {
  /** Stable connector and MCP server id. */
  readonly id: string
  /** User-facing connector name. */
  readonly name: string
  /** MCP Streamable HTTP endpoint. */
  readonly url: string
  /** Whether the Host starts this connector. */
  readonly enabled: boolean
  /** Whether the endpoint uses a stored Bearer token. */
  readonly requiresBearer: boolean
  /** Host credential reference for setting or clearing the token. */
  readonly credentialRef: string
  /** Whether the Host has a credential for this reference. */
  readonly credentialConfigured: boolean
  /** Whether the credential provider accepts writes. */
  readonly credentialWritable: boolean
  /** Current connection lifecycle state. */
  readonly state: 'disabled' | 'needs-credentials' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'stopped'
  /** Failed attempts in the current outage. */
  readonly attempts: number
  /** Tools currently registered by the MCP server. */
  readonly tools: readonly McpConnectorTool[]
}
