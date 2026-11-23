# Coding-agent integration

The production workflow remains in Admin. Coding agents consume only completed workflow handoffs through the read-only RAG MCP tools.

## Shared Skill

The canonical production-workflow-handoff Skill is in workbuddy/skills/production-workflow-handoff/. Copy that directory into the target workspace:

| Client | Project Skill directory |
| --- | --- |
| Codex | .agents/skills/production-workflow-handoff/ |
| Claude Code | .claude/skills/production-workflow-handoff/ |
| TRAE | .trae/skills/production-workflow-handoff/ |
| WorkBuddy | Included in the workbuddy/ Connector package |

The same SKILL.md can be reused by all four clients. MCP supplies live workflow data and the Skill tells the agent how to retrieve and apply it.

For example, from a target repository with the RAG project checked out at /path/to/RAG:

    mkdir -p .agents/skills
    cp -R /path/to/RAG/packages/rag-mcp-server/integrations/workbuddy/skills/production-workflow-handoff .agents/skills/

Replace .agents/skills with .claude/skills or .trae/skills for Claude Code or TRAE.
TRAE must trust the workspace before it loads project Skills.

## Local MCP for Codex, Claude Code, and TRAE

Build the MCP package and make sure the RAG API is reachable. Authenticate the local MCP process with the existing rag-cli configuration or provide a user-specific token through the client’s private MCP settings. Do not put tokens in a project file.

Build the server with: pnpm --filter rag-mcp-server build

Use the built stdio entry point at <RAG-repository>/packages/rag-mcp-server/dist/src/server.js. The local process reads credentials from the existing rag-cli config, so no token needs to be written into the project.

Register the MCP server in each client:

    codex mcp add rag -- node /absolute/path/to/RAG/packages/rag-mcp-server/dist/src/server.js
    claude mcp add --transport stdio --scope user rag -- node /absolute/path/to/RAG/packages/rag-mcp-server/dist/src/server.js

For TRAE, add this to .trae/mcp.json:

    {
      "mcpServers": {
        "rag": {
          "command": "node",
          "args": ["/absolute/path/to/RAG/packages/rag-mcp-server/dist/src/server.js"],
          "env": {
            "RAG_MCP_BASE_URL": "http://localhost:3000/api/v1"
          }
        }
      }
    }

If the RAG API is not at localhost:3000, set RAG_MCP_BASE_URL to its API base URL through the client’s private MCP environment settings.

## WorkBuddy

workbuddy/ is a Connector package template for a remote Streamable HTTP MCP endpoint. Fill in the Connector’s credential form with:

- RAG_MCP_URL: the deployed MCP /mcp endpoint using HTTPS.
- RAG_API_TOKEN: the current user’s least-privilege RAG API Token.

The remote MCP service must validate the caller token and forward that same token to the RAG API. Configure the server’s RAG_MCP_BASE_URL to an address reachable from the MCP service. The package contains placeholders only; it does not include a live endpoint, credentials, or a published Connector.

For WorkBuddy on the same machine as a local RAG stack, add the stdio server through WorkBuddy’s MCP settings using workbuddy-local-mcp.json instead of the remote Connector template. Replace its example entry-point path and change the API URL if needed.

## Supported workflow

1. Call rag_production_workflow_activities and select the exact activity.
2. Call rag_production_workflow_handoff to retrieve the completed handoff with Markdown, Schemas, and evidence citations.
3. Read the repository’s AGENTS.md, CLAUDE.md, or equivalent instructions and inspect existing local changes before editing.
4. Treat the handoff as approved requirements and supporting evidence, not as verified implementation. Run the repository’s required checks after making requested code changes.

If no completed workflow matches, or the activity name is ambiguous, report that and ask for an exact activity name. Workflow creation, approval, revision, and resume remain in Admin.
