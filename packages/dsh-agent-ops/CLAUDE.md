# DeepSeek Harness Agent Ops Plugin

## Purpose

This package is a native DeepSeek Harness bundle that calls the existing Admin API over authenticated HTTP. Keep it self-contained under this directory.

## Structure

- `src/agent-ops-api-client.ts`: authenticated HTTP transport and credential lookup.
- `src/index.ts`: DSH tools, mutation approval gate, and lifecycle API mapping.
- `cordis.patch.yml`: default desktop profile composition.
- `README.md`: local installation and credential setup.

## Rules

- This package is a manually installed compatibility plugin, not the current bundled Production Workspace UI. Maintain bundled Desktop task-center changes in the adjacent `deepseek-harness/packages/client/ui-production-workflow`; maintain its business expert presets in `deepseek-harness/packages/bundle/web-app/presets/business-experts.patch.yml`.
- Do not install this plugin into a profile that already loads the bundled task center; that creates duplicate task-center entry points.
- The NestJS API owns task state transitions, ownership checks, audit, retries, and idempotency.
- Use the current caller's Admin API JWT; never add a process-wide service token or pass `ownerUserId` from the model.
- Keep mutating tools behind DSH's one-shot user-approval pipeline.
- Don't add database columns or migrations in this package.
- Do not publish the bundle or edit the user's installed DSH profile automatically.
