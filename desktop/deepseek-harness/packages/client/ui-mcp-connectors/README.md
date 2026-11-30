---
description: "Desktop settings page for adding, inspecting, reconnecting, and removing MCP connectors."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-mcp-connectors

English | [中文](README.zh.md)

## Summary

The Desktop **Plugins** settings page includes an **MCP connectors** entry. It adds Streamable HTTP endpoints, displays connection state and published tools, and supports enable, reconnect, credential rotation, and removal. The page is mounted only while the Desktop Host serves mcp-connectors and grants access to its Remote namespace.

## Credential handling

The page sends a newly entered Bearer token once through remote.credentials.set. The Host resolves it for the MCP transport. The configuration document stores only connector metadata and whether Bearer authentication is required. Later reads show only whether a credential is configured and writable; a password field always starts blank.

Remote endpoints must use HTTPS. HTTP is accepted only for loopback URLs, and URLs with embedded credentials, query strings, or fragments are rejected.

## Understand the implementation

The browser half binds the mcp-connectors configuration form, invokes the generated mcpConnectors Remote methods, and contributes the page to the Built-in Plugins settings slot. The Host controller owns connector lifecycles and the normal MCP client reconnect policy.
