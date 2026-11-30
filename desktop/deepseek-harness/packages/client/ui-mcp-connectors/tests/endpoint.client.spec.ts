import { describe, expect, it } from 'vitest'
import { validEndpoint } from '../src/client/ConnectorSettingsTab.tsx'

describe('MCP connector endpoint input', () => {
  it.each([
    'https://mcp.example.com/mcp',
    'http://localhost:8787/mcp',
    'http://127.0.0.1:8787/mcp',
    'http://[::1]:8787/mcp',
  ])('accepts %s', (url) => {
    expect(validEndpoint(url)).toBe(true)
  })

  it.each([
    'http://mcp.example.com/mcp',
    'https://user:pass@mcp.example.com/mcp',
    'https://mcp.example.com/mcp?token=secret',
    'https://mcp.example.com/mcp#fragment',
    'not a URL',
  ])('rejects %s', (url) => {
    expect(validEndpoint(url)).toBe(false)
  })
})
