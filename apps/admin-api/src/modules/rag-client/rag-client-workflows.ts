import { RagClientContentBase } from "./rag-client-content";
import {
  PRODUCTION_CODING_TASK_ACTION_TIMEOUT_MS,
  PRODUCTION_WORKFLOW_READ_TIMEOUT_MS,
  WORKSPACE_PREVIEW_TIMEOUT_MS,
} from "./rag-client.constants";

const WORKFLOW_START_TIMEOUT_MS = 60_000;

export abstract class RagClientWorkflowBase extends RagClientContentBase {
  getProductionGitProviders() {
    return this.getJson<Record<string, unknown>[]>(
      "/rag/admin/agent-ops/git/providers"
    );
  }

  getProductionGitRepositories(provider: string) {
    return this.getJson<Record<string, unknown>[]>(
      `/rag/admin/agent-ops/git/repositories${this.toQueryString({
        provider,
      })}`,
      30_000
    );
  }

  startProductionWorkflow(ownerUserId: string, body: unknown) {
    return this.request<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      true,
      WORKFLOW_START_TIMEOUT_MS
    );
  }

  listProductionWorkflows(ownerUserId: string) {
    return this.getJson<Record<string, unknown>[]>(
      `/rag/admin/agent-ops/workflows${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      PRODUCTION_WORKFLOW_READ_TIMEOUT_MS
    );
  }

  listProductionComponentRules(query = "", limit = 18) {
    return this.getJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/component-rules${this.toQueryString({
        q: query,
        limit,
      })}`
    );
  }

  listProductionActivityTemplates(query = "", limit = 4) {
    return this.getJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/activity-templates${this.toQueryString({
        q: query,
        limit,
      })}`
    );
  }

  getProductionActivityGraph(query = "") {
    return this.getJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/activity-graph${this.toQueryString({ q: query })}`
    );
  }

  importProductionPlaywayGraph(ownerUserId: string, body: unknown) {
    return this.postJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/production/playway-graph/import${this.toQueryString(
        { ownerUserId: this.mapAdminUserId(ownerUserId) }
      )}`,
      body
    );
  }

  resumeProductionWorkflow(
    threadId: string,
    ownerUserId: string,
    body: unknown
  ) {
    return this.postJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/resume${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      body
    );
  }

  reviseProductionWorkflow(
    threadId: string,
    ownerUserId: string,
    body: unknown
  ) {
    return this.postJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/revise${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      body
    );
  }

  cancelProductionWorkflow(
    threadId: string,
    ownerUserId: string,
    body: unknown
  ) {
    return this.postJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/cancel${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      body
    );
  }

  getProductionWorkflow(threadId: string, ownerUserId: string) {
    return this.getJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      PRODUCTION_WORKFLOW_READ_TIMEOUT_MS
    );
  }

  getProductionWorkflowCodingContext(threadId: string, ownerUserId: string) {
    return this.getJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/coding-context${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      PRODUCTION_WORKFLOW_READ_TIMEOUT_MS
    );
  }

  getProductionWorkflowArtifacts(threadId: string, ownerUserId: string) {
    return this.getJson<Record<string, unknown>[]>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/artifacts${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      PRODUCTION_WORKFLOW_READ_TIMEOUT_MS
    );
  }

  generateProductionWorkflowArtifacts(
    threadId: string,
    ownerUserId: string,
    body: unknown
  ) {
    return this.request<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/artifacts/generate${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      true,
      180_000
    );
  }

  proposeProductionWorkflowArtifactEdit(
    threadId: string,
    ownerUserId: string,
    body: unknown
  ) {
    return this.request<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/artifacts/edit${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      true,
      120_000
    );
  }

  proposeProductionWorkflowCodeEdit(
    threadId: string,
    ownerUserId: string,
    body: unknown
  ) {
    return this.request<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/artifacts/code-edit${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      true,
      120_000
    );
  }

  applyProductionWorkflowCodeEdit(
    threadId: string,
    ownerUserId: string,
    body: unknown
  ) {
    return this.request<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/artifacts/code-edit/apply${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      true,
      180_000
    );
  }

  applyProductionWorkflowArtifactEdit(
    threadId: string,
    ownerUserId: string,
    body: unknown
  ) {
    return this.request<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/artifacts/apply${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      true,
      180_000
    );
  }

  restoreProductionWorkflowArtifactVersion(
    threadId: string,
    ownerUserId: string,
    body: unknown
  ) {
    return this.request<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/artifacts/restore${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      true,
      180_000
    );
  }

  simulateProductionWorkflowArtifactSync(
    threadId: string,
    ownerUserId: string,
    artifactId: string
  ) {
    return this.request<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/artifacts/${encodeURIComponent(
        artifactId
      )}/simulated-sync${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      { method: "POST" },
      true,
      30_000
    );
  }

  previewProductionWorkflowArtifact(
    threadId: string,
    ownerUserId: string,
    artifactId: string
  ) {
    return this.getJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/artifacts/${encodeURIComponent(
        artifactId
      )}/preview${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      30_000
    );
  }

  sourceProductionWorkflowArtifact(
    threadId: string,
    ownerUserId: string,
    artifactId: string
  ) {
    return this.getJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/artifacts/${encodeURIComponent(artifactId)}/source${this.toQueryString(
        { ownerUserId: this.mapAdminUserId(ownerUserId) }
      )}`,
      30_000
    );
  }

  downloadProductionWorkflowArtifact(
    threadId: string,
    ownerUserId: string,
    artifactId: string
  ) {
    return this.requestRaw(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/artifacts/${encodeURIComponent(
        artifactId
      )}/download${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      true,
      {},
      "GET",
      undefined,
      30_000
    );
  }

  getProductionWorkflowWorkspace(
    threadId: string,
    ownerUserId: string,
    tenantId: string | undefined
  ) {
    return this.getJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/workspace${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
        tenantId,
      })}`,
      30_000
    );
  }

  startProductionWorkflowWorkspace(
    threadId: string,
    ownerUserId: string,
    tenantId: string | undefined,
    body: unknown
  ) {
    return this.request<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/workspace/start${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
        tenantId,
      })}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      true,
      180_000
    );
  }

  pushProductionWorkflowWorkspaceBranch(
    threadId: string,
    ownerUserId: string,
    tenantId: string | undefined,
    body: unknown
  ) {
    return this.request<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/workspace/push${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
        tenantId,
      })}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      true,
      180_000
    );
  }

  runProductionWorkflowWorkspaceAgent(
    threadId: string,
    ownerUserId: string,
    tenantId: string | undefined,
    body: unknown
  ) {
    return this.request<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/workspace/agent${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
        tenantId,
      })}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      true,
      530_000
    );
  }

  submitProductionWorkflowWorkspaceCodingTask(
    threadId: string,
    ownerUserId: string,
    tenantId: string | undefined,
    body: unknown
  ) {
    return this.request<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/workspace/coding-tasks${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
        tenantId,
      })}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      true,
      30_000
    );
  }

  getProductionWorkflowWorkspaceCodingTask(
    threadId: string,
    taskId: string,
    ownerUserId: string,
    tenantId: string | undefined
  ) {
    return this.getJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/workspace/coding-tasks/${encodeURIComponent(
        taskId
      )}${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
        tenantId,
      })}`,
      30_000
    );
  }

  downloadProductionWorkflowWorkspaceCodingTaskReport(
    threadId: string,
    taskId: string,
    ownerUserId: string,
    tenantId: string | undefined
  ) {
    return this.requestRaw(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/workspace/coding-tasks/${encodeURIComponent(
        taskId
      )}/report/download${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
        tenantId,
      })}`,
      true,
      {},
      "GET",
      undefined,
      30_000
    );
  }

  downloadProductionWorkflowWorkspaceCodingTaskLogs(
    threadId: string,
    taskId: string,
    ownerUserId: string,
    tenantId: string | undefined
  ) {
    return this.requestRaw(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/workspace/coding-tasks/${encodeURIComponent(
        taskId
      )}/logs/download${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
        tenantId,
      })}`,
      true,
      {},
      "GET",
      undefined,
      30_000
    );
  }

  reviewProductionWorkflowWorkspaceCodingTask(
    threadId: string,
    taskId: string,
    ownerUserId: string,
    tenantId: string | undefined,
    body: unknown
  ) {
    return this.postJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/workspace/coding-tasks/${encodeURIComponent(
        taskId
      )}/review${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
        tenantId,
      })}`,
      body
    );
  }

  cancelProductionWorkflowWorkspaceCodingTask(
    threadId: string,
    taskId: string,
    ownerUserId: string,
    tenantId: string | undefined,
    body: unknown
  ) {
    return this.postJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/workspace/coding-tasks/${encodeURIComponent(
        taskId
      )}/cancel${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
        tenantId,
      })}`,
      body
    );
  }

  resumeProductionWorkflowWorkspaceCodingTask(
    threadId: string,
    taskId: string,
    ownerUserId: string,
    tenantId: string | undefined
  ) {
    return this.postJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/workspace/coding-tasks/${encodeURIComponent(
        taskId
      )}/resume${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
        tenantId,
      })}`,
      {},
      PRODUCTION_CODING_TASK_ACTION_TIMEOUT_MS
    );
  }

  runProductionWorkflowWorkspaceCommand(
    threadId: string,
    ownerUserId: string,
    tenantId: string | undefined,
    body: unknown
  ) {
    return this.request<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/workspace/command${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
        tenantId,
      })}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      true,
      270_000
    );
  }

  startProductionWorkflowWorkspaceDevServer(
    threadId: string,
    ownerUserId: string,
    tenantId: string | undefined,
    body: unknown
  ) {
    return this.request<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/workspace/dev-server/start${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
        tenantId,
      })}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      true,
      60_000
    );
  }

  stopProductionWorkflowWorkspaceDevServer(
    threadId: string,
    ownerUserId: string,
    tenantId: string | undefined
  ) {
    return this.postJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/workspace/dev-server/stop${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
        tenantId,
      })}`,
      {}
    );
  }

  createProductionWorkflowWorkspacePreviewTicket(
    threadId: string,
    ownerUserId: string,
    tenantId: string | undefined,
    body: unknown
  ) {
    return this.request<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/workspace/preview-ticket${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
        tenantId,
      })}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      true,
      30_000
    );
  }

  proxyProductionWorkflowWorkspacePreview(
    ticket: string,
    threadId: string,
    request: {
      method: "GET" | "HEAD";
      path: string;
      query: string;
      headers: Record<string, string>;
      signal?: AbortSignal;
    }
  ) {
    const encodedPath = request.path
      .split("/")
      .filter(Boolean)
      .map((segment) => encodeURIComponent(segment))
      .join("/");
    const requestPath = `/rag/admin/agent-ops/workflows/${encodeURIComponent(
      threadId
    )}/workspace/preview/${encodeURIComponent(ticket)}${
      encodedPath ? `/${encodedPath}` : ""
    }${request.query ? `?${request.query}` : ""}`;
    if (request.signal) {
      return this.requestRaw(
        requestPath,
        true,
        request.headers,
        request.method,
        undefined,
        WORKSPACE_PREVIEW_TIMEOUT_MS,
        request.signal
      );
    }
    return this.requestRaw(
      requestPath,
      true,
      request.headers,
      request.method,
      undefined,
      WORKSPACE_PREVIEW_TIMEOUT_MS
    );
  }

  exportProductionWorkflowWorkspace(
    threadId: string,
    ownerUserId: string,
    tenantId: string | undefined
  ) {
    return this.request<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/workspace/export${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
        tenantId,
      })}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      },
      true,
      180_000
    );
  }

  deleteProductionWorkflowWorkspace(
    threadId: string,
    ownerUserId: string,
    tenantId: string | undefined,
    body: { confirmDiscard: true }
  ) {
    return this.request<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/workspace${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
        tenantId,
      })}`,
      {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      true
    );
  }

  getProductionPlaywayPreview(threadId: string, ownerUserId: string) {
    return this.getJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/playway-preview${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`
    );
  }

  generateProductionWorkflowProject(threadId: string, ownerUserId: string) {
    return this.request<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/generate-project${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      },
      true,
      180_000
    );
  }

  generateProductionWorkflowProjectZip(threadId: string, ownerUserId: string) {
    return this.requestRaw(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/generate-project-zip${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      true,
      { "content-type": "application/json" },
      "POST",
      "{}",
      180_000
    );
  }

  getProductionWorkflowDelivery(threadId: string, ownerUserId: string) {
    return this.getJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/delivery${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      PRODUCTION_WORKFLOW_READ_TIMEOUT_MS
    );
  }

  proposeProductionWorkflowDeliverySpec(
    threadId: string,
    ownerUserId: string,
    body: unknown
  ) {
    return this.postJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/delivery/spec${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      body,
      WORKFLOW_START_TIMEOUT_MS
    );
  }

  approveProductionWorkflowDeliverySpec(
    threadId: string,
    ownerUserId: string,
    body: unknown
  ) {
    return this.postJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/delivery/spec/approve${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      body,
      WORKFLOW_START_TIMEOUT_MS
    );
  }

  startProductionWorkflowDeliveryCoding(
    threadId: string,
    ownerUserId: string,
    body: unknown
  ) {
    return this.postJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/delivery/coding/start${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      body,
      WORKFLOW_START_TIMEOUT_MS
    );
  }

  pauseProductionWorkflowDeliveryCoding(threadId: string, ownerUserId: string) {
    return this.postJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/delivery/coding/pause${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      {},
      WORKFLOW_START_TIMEOUT_MS
    );
  }

  resumeProductionWorkflowDeliveryCoding(
    threadId: string,
    ownerUserId: string
  ) {
    return this.postJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/delivery/coding/resume${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      {},
      WORKFLOW_START_TIMEOUT_MS
    );
  }

  cancelProductionWorkflowDeliveryCoding(
    threadId: string,
    ownerUserId: string,
    body: unknown
  ) {
    return this.postJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/delivery/coding/cancel${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      body,
      WORKFLOW_START_TIMEOUT_MS
    );
  }

  retryProductionWorkflowDeliveryCi(threadId: string, ownerUserId: string) {
    return this.postJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/delivery/ci/retry${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      {},
      WORKFLOW_START_TIMEOUT_MS
    );
  }

  reviewProductionWorkflowDelivery(
    threadId: string,
    ownerUserId: string,
    body: unknown
  ) {
    return this.postJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/delivery/review${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      body,
      WORKFLOW_START_TIMEOUT_MS
    );
  }

  reworkProductionWorkflowDelivery(
    threadId: string,
    ownerUserId: string,
    body: unknown
  ) {
    return this.postJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/delivery/rework${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      body,
      WORKFLOW_START_TIMEOUT_MS
    );
  }

  deployProductionWorkflowDelivery(
    threadId: string,
    ownerUserId: string,
    body: unknown
  ) {
    return this.postJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/delivery/deployment${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      body,
      WORKFLOW_START_TIMEOUT_MS
    );
  }

  reconcileProductionWorkflowDeliveryDeployment(
    threadId: string,
    ownerUserId: string
  ) {
    return this.postJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/delivery/deployment/reconcile${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      {},
      WORKFLOW_START_TIMEOUT_MS
    );
  }

  rollbackProductionWorkflowDeliveryDeployment(
    threadId: string,
    ownerUserId: string,
    body: unknown
  ) {
    return this.postJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/delivery/deployment/rollback${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      body,
      WORKFLOW_START_TIMEOUT_MS
    );
  }

  decideProductionWorkflowDeliveryAcceptance(
    threadId: string,
    ownerUserId: string,
    body: unknown
  ) {
    return this.postJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/delivery/acceptance${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      body,
      WORKFLOW_START_TIMEOUT_MS
    );
  }

  archiveProductionWorkflowDelivery(threadId: string, ownerUserId: string) {
    return this.postJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/delivery/archive${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      {},
      WORKFLOW_START_TIMEOUT_MS
    );
  }

  createProductionWorkflowDeliveryPullRequest(
    threadId: string,
    ownerUserId: string,
    body: unknown
  ) {
    return this.postJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/delivery/pull-request${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      body,
      WORKFLOW_START_TIMEOUT_MS
    );
  }

  refreshProductionWorkflowDeliveryPullRequest(
    threadId: string,
    ownerUserId: string
  ) {
    return this.postJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/delivery/pull-request/refresh${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      {},
      WORKFLOW_START_TIMEOUT_MS
    );
  }

  getProductionWorkflowDeliveryMergeCheck(
    threadId: string,
    ownerUserId: string
  ) {
    return this.getJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/delivery/merge-check${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      PRODUCTION_WORKFLOW_READ_TIMEOUT_MS
    );
  }

  getProductionWorkflowDeliveryCandidateDiff(
    threadId: string,
    ownerUserId: string
  ) {
    return this.getJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/delivery/candidate/diff${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      PRODUCTION_WORKFLOW_READ_TIMEOUT_MS
    );
  }

  getProductionWorkflowDeliveryObservability(
    threadId: string,
    ownerUserId: string
  ) {
    return this.getJson<Record<string, unknown>>(
      `/rag/admin/agent-ops/workflows/${encodeURIComponent(
        threadId
      )}/delivery/observability${this.toQueryString({
        ownerUserId: this.mapAdminUserId(ownerUserId),
      })}`,
      PRODUCTION_WORKFLOW_READ_TIMEOUT_MS
    );
  }
}
