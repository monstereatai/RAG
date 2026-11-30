---
description: "Host service for Desktop-owned MCP Streamable HTTP connectors with credentials kept in the Host."
kind: "package-reference"
---

# @deepseek-ai/dsh-api-mcp-connectors-controller

English | [中文](README.zh.md)

## Summary

The controller owns MCP connector definitions for the Desktop profile, starts and stops MCP client fibers, and exposes a redacted status and tool catalog through the mcpConnectors Remote namespace. Bearer values are resolved and stored through the Host credential provider; Remote results never include them.

## Use this package

Mount one @deepseek-ai/dsh-api-mcp-connectors-controller row in the Desktop profile with a connectors array. Each row has a stable lowercase ID, a display name, a Streamable HTTP URL, requiresBearer, and enabled. Remote endpoints must use HTTPS. Plain HTTP is accepted only for loopback addresses. Credentials, query strings, and URL fragments are rejected so tokens stay in the credential provider.

The controller mounts one @deepseek-ai/dsh-mcp-client fiber per enabled connector. The MCP client handles protocol discovery and reconnects; its tools join the normal tool registry. The browser page uses the mcpConnectors/list and mcpConnectors/reconnect methods and can only write or remove credential values through the existing credentials Remote.

## Understand the implementation

McpConnectorController validates connector identities and endpoint transport before starting fibers. The list projection contains connector metadata, credential presence and writability, connection state, retry count, and bounded tool descriptions. It deliberately omits resolved credential values and transport errors.

## Known limitations

- This page supports Streamable HTTP and optional Bearer credentials. Stdio, OAuth flows, and arbitrary headers are not exposed.
- Remote endpoints require HTTPS; local loopback endpoints may use HTTP.
