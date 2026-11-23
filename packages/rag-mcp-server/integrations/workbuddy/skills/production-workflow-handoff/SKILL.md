---
name: production-workflow-handoff
description: Use approved production-workflow deliverables to plan or implement a product, design, frontend, backend, QA, or operations task in the current repository.
---

# Production workflow handoff

Use this Skill when the user asks to work from an activity, production workflow, approved handoff, or its generated requirements and Schemas.

## Retrieve the handoff

1. Call rag_production_workflow_activities with no arguments to list activities visible to the current user. Use its activity name, status, completed roles, and update time to select a workflow.
2. Match the user's request to an exact activity name. If a partial name could match different activities, ask the user to choose an exact name.
3. Call rag_production_workflow_handoff with that exact activityName. The server returns the most recently updated completed workflow matching that name and includes its Markdown deliverables, low-code Schemas, and RAG evidence citations.
4. If no completed workflow matches, report the activity state and direct the user to finish or approve it in Admin. Do not treat a pending or failed workflow as approved.
5. If the user asks for an older workflow run, explain that this tool selects the latest completed match and direct them to export the requested run from Admin.

The WorkBuddy Connector exposes only these two tools. The broader MCP server also has separate read-only tools for workflow context and status, but they are not needed to retrieve an approved handoff.

## Apply it in the repository

1. Read the current repository's AGENTS.md, CLAUDE.md, or equivalent project instructions. Inspect the relevant source and tests, and check the existing worktree changes before editing.
2. Use the product, design, frontend, backend, QA, and operations deliverables as the approved scope. Preserve dependencies and acceptance conditions across roles.
3. Keep claims tied to the supplied RAG_EVIDENCE citations. Mark unsupported rules, values, APIs, or decisions as unresolved; do not invent missing business facts.
4. Treat generated Markdown and Schemas as requirements and inputs. They are not proof that code is implemented or verified.
5. Implement only the changes the user requested. Follow repository rules for approvals, destructive changes, secrets, migrations, publishing, and deployment.
6. Run the repository's required checks for code changes and report the exact commands and results.

## Boundaries

- These MCP tools are read-only. They can list activities and retrieve completed handoffs; they cannot start, approve, revise, resume, publish, or deploy a workflow.
- Never use another user's identity or a shared token to retrieve a handoff. The RAG API enforces caller, tenant, and resource permissions.
- On an authentication error, ask the user to reconnect their own RAG API Token. Never retry with a different account or shared credential.
- Do not copy a handoff into another repository unless the user requests implementation or asks to save the deliverables.
- If the user asks to create, approve, or resume a workflow, direct them to the Admin workflow interface.
