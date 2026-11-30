import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { createVolatile } from '../../../../vendor/cosmokit/src/volatile.ts'
import {
  connectorCredentialRef, McpConnectorController, validateConnectorDefinitions,
  type McpConnectorConfig,
} from '../src/index.ts'

const contexts: Context[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

function connector(overrides: Partial<McpConnectorConfig> = {}): McpConnectorConfig {
  return {
    id: 'docs',
    name: 'Docs',
    url: 'https://mcp.example.com/mcp',
    requiresBearer: false,
    enabled: false,
    ...overrides,
  }
}

describe('Desktop MCP connector configuration', () => {
  it('uses a stable local credential reference for each connector id', () => {
    expect(connectorCredentialRef('docs-search')).toBe('DSH_MCP_DOCS_HSEARCH_TOKEN')
    expect(connectorCredentialRef('docs_search')).toBe('DSH_MCP_DOCS_USEARCH_TOKEN')
    expect(connectorCredentialRef('docs-search')).not.toBe(connectorCredentialRef('docs_search'))
  })

  it('accepts HTTPS remotes and loopback HTTP endpoints', () => {
    expect(() => { validateConnectorDefinitions([
      connector(),
      connector({ id: 'local', url: 'http://localhost:8787/mcp' }),
      connector({ id: 'ipv6', url: 'http://[::1]:8787/mcp' }),
    ]) }).not.toThrow()
  })

  it.each([
    'http://mcp.example.com/mcp',
    'https://user:pass@mcp.example.com/mcp',
    'https://mcp.example.com/mcp?token=secret',
    'https://mcp.example.com/mcp#fragment',
  ])('rejects unsafe endpoint %s', (url) => {
    expect(() => { validateConnectorDefinitions([connector({ url })]) }).toThrow()
  })

  it('rejects duplicate tool namespaces', () => {
    expect(() => { validateConnectorDefinitions([connector(), connector({ name: 'Other' })]) })
      .toThrow('duplicate connector id')
  })

  it('returns only display-safe connector state, never credential values', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    const secret = 'fixture-secret-token'
    ctx.provide('credentials', {
      resolve: async () => ({ value: secret, source: 'file' }),
      describe: async () => ({ configured: true, writable: true }),
    } as never)
    ctx.provide('tools', { definitions: () => [] } as never)

    const controller = new McpConnectorController(ctx, {
      connectors: createVolatile([connector({ requiresBearer: true })]),
    })
    const rows = await controller.list()
    expect(rows[0]).toMatchObject({
      id: 'docs',
      credentialConfigured: true,
      state: 'disabled',
      tools: [],
    })
    expect(JSON.stringify(rows)).not.toContain(secret)
    expect(rows[0]).not.toHaveProperty('token')
  })
})
