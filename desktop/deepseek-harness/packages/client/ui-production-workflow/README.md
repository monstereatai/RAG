---
description: "Built-in project task workspace for the macOS desktop product, backed by the RAG production workflow API."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-production-workflow

## Summary

The Web and Desktop bundle includes a first-party project task panel for production workflows. It reads workflow, task, artifact, and lifecycle-event data from the RAG Admin API; the RAG backend remains the task lifecycle owner.

The panel can create a production workflow, generate a React page or NestJS API ZIP, submit coding and verification tasks, resume them from saved Agent Loop checkpoints, cancel them, and record review decisions. Tasks that fail before a checkpoint is saved must be submitted as a new task because their work cannot be safely replayed. Users sign in with their Admin API account in the panel. The Host stores access and refresh tokens in the Harness credential store, refreshes them as needed, and never sends them to the browser renderer.

## Use this package

This package is part of the WorkBuddy-style product fork's default Web composition. The Web app and Electron desktop load the same Client UI package. It is not installed by users as a third-party plugin.

The default API base URL is `http://localhost:3001/api`. A profile may override `apiBaseUrl`, `accessTokenRef`, `refreshTokenRef`, `timeoutMs`, or `workflowStartTimeoutMs` in the package entry configuration. Ordinary Admin API requests use `timeoutMs` (15,000 ms by default); workflow creation uses `workflowStartTimeoutMs` (70,000 ms by default).

Enterprise Collaboration signs in to the employee API at `collaborationApiBaseUrl`. Under Project Space, open a linked workflow and choose Tasks and artifacts. Files with completed storage can be downloaded with their original filenames and bytes. The employee API checks project membership, the workflow link, and artifact ownership before returning the file.

In an e-commerce project, run a report for the shop before submitting a sale change. Sales approvals show the base snapshot, proposed sale, and risk level. A project owner or administrator can approve or reject the exact proposal. Approval returns the new source ID and clears the displayed report so the next query uses the current snapshot. The approver can send the receipt to a linked work group. Group members with project access can open the receipt from the message.

In an analytics project, submit a question against the authorized catalog. The receipt keeps the source, metric, filters, run ID, task ID, and read-only SQL. Filter the returned table, page through the rows, or choose a numeric column for a chart. Use the run ID to reopen a query and download its report, workbook, or CSV results when available.

Project editors can submit frontend coding, backend coding, or QA verification from a ready code ZIP. Task details show the original task ID, child run ID, and parent production run ID. Cancellation keeps the current task and run, and checkpoint recovery relies on the existing CodingTask replay checks.

QA task details show the source version, saved check outcomes, permitted commands, exit codes, and suggested fixes where available. Members with access to the task can download its report, logs, and the exact source ZIP identified by the report. Project editors can record approval or rejection, with a comment required for rejection. The saved review leaves the original check outcomes visible.

Coding task verification shows saved checks and a file change summary with recorded paths and SHA-256 hashes. Missing checks have an explicit empty state.

Compare file versions opens the changed lines for a recorded path when the stored base and output content match the verification hashes. If either side is unavailable, the file change summary remains visible.

## Understand the implementation

- The Client registers a global sidebar panel through DSH's `sidebar.panellist` and `main` slots.
- The Host reads the credential for each request and calls the existing Admin API. It owns no duplicate task state machine.
- The UI displays the six workflow roles (product, design, frontend, backend, QA, and operations) with current, waiting, or completed state; selecting a role filters its linked tasks.
- The UI also displays projects/workflows, review state, artifacts, and persisted lifecycle events.
- When no project exists, the main action opens the workflow form in the desktop panel. A Coding or QA task can then generate a matching starter ZIP and submit against that artifact.

## Model Experience

Indirectly, through the visible production task workspace; this package adds no model context.

#### KV Cache effect

The package makes no model request and does not change the prompt prefix.

## Known Limitations and Deferred Work

- **Generated project targets** — desktop artifact generation currently offers React page packages for frontend and QA tasks and NestJS API packages for backend tasks; Git repository selection and other generated targets are not exposed in this panel.

## Group messages and notifications

Apply the RAG API enterprise workspace migration before using these features. Employee credentials stay in the Host. Mention an active group member to create an inbox item. Muted groups are hidden from the inbox until unmuted. Opening an item checks access again and navigates to the source message.

Attach one file to a text message. The default limit is 20 MiB. Retry in the same composer to send only missing parts. PNG, JPEG and text have inline previews. Other files can be downloaded. Uploads and notifications have no default expiry. The server can lower the limit with `GROUP_ATTACHMENT_MAX_BYTES` or set a positive `GROUP_ATTACHMENT_TTL_SECONDS` for new uploads. Expiry blocks access without deleting stored objects.

## Continuing a group task locally

For a completed private agent reply in a project message, choose **Continue on this device** and select a linked workspace. The client rechecks the link and reply version, then appends the message and reply to a standard DSH draft. Review it before sending. File and terminal access follow local DSH permissions.

Keep the same desktop profile between launches. The Host reuses the Admin and Employee sessions separately. Network failures, rate limits and service outages during refresh preserve the stored credentials. Use **Retry connection** when the service recovers. A rejected refresh or an explicit sign-out still requires valid credentials.
