# WorkBuddy Connector template

This directory is a local Connector package template for connecting WorkBuddy to the RAG production-workflow handoff tools. Its MCP config disables every tool except listing activities and retrieving completed handoffs.

## Configure

1. Provide an HTTPS Streamable HTTP endpoint in RAG_MCP_URL.
2. Provide the current user's RAG API Token in RAG_API_TOKEN.
3. Make sure the MCP service is configured with a reachable RAG_MCP_BASE_URL and exposes the read-only workflow handoff tools.
4. Package this directory and submit it through the WorkBuddy Open Platform review flow. Marketplace publication is a separate action and is not part of this repository package.

The token is collected as a password field and sent in the Authorization header for each MCP request. The MCP service validates it against the RAG API and forwards the same caller token. Never replace it with a shared process-level account.

For local-only use, configure the stdio MCP server through WorkBuddy's local MCP settings instead of this remote Connector.
