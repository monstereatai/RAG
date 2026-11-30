/**
 * C03.01 — QA 消息转产研/项目的确认请求契约。
 * 来源 message 用 conversation threadId + messageId 关联；执行侧复用现有 start workflow API。
 */
export interface QaConvertToWorkflowRequest {
  /** 当前 QA 会话 */
  threadId: string;
  /** 作为 brief 来源的消息 */
  messageId: string;
  /** 消息正文或摘要，映射到 workflow brief */
  brief: string;
  /** 产研 projectId（现有 StartProductionWorkflowDto 必填） */
  projectId: string;
  /** 可选：企业协作业务项目 */
  collaborationProjectId?: string;
  /** 幂等键；重复点击应复用同一 requestId */
  requestId: string;
}

export interface QaConvertToWorkflowResult {
  workflowThreadId: string;
  source: Pick<QaConvertToWorkflowRequest, 'threadId' | 'messageId'>;
}

const PENDING_KEY = 'qa_ops_convert_workflow_pending_v1';

export function buildQaConvertRequest(input: {
  threadId: string;
  messageId: string;
  brief: string;
  projectId: string;
  collaborationProjectId?: string;
}): QaConvertToWorkflowRequest {
  const normalized = {
    threadId: input.threadId.trim(),
    messageId: input.messageId.trim(),
    brief: input.brief.trim(),
    projectId: input.projectId.trim(),
    collaborationProjectId: input.collaborationProjectId?.trim() || undefined,
  };
  const serialized = JSON.stringify(normalized);
  let requestId = '';
  try {
    const stored = window.localStorage.getItem(PENDING_KEY);
    const pending = stored
      ? (JSON.parse(stored) as { requestId?: string; serialized?: string })
      : null;
    requestId =
      pending?.serialized === serialized && typeof pending.requestId === 'string'
        ? pending.requestId
        : window.crypto.randomUUID();
    window.localStorage.setItem(
      PENDING_KEY,
      JSON.stringify({ requestId, serialized }),
    );
  } catch {
    requestId = window.crypto.randomUUID();
  }
  return { ...normalized, requestId };
}

export function clearQaConvertPending() {
  try {
    window.localStorage.removeItem(PENDING_KEY);
  } catch {
    // ignore storage failures
  }
}

export function qaMessageDeepLink(threadId: string, messageId?: string) {
  const params = new URLSearchParams({ threadId });
  if (messageId?.trim()) params.set('messageId', messageId.trim());
  return `/qa-ops?${params.toString()}`;
}

/** C03.03 — open QA workbench scoped to a production project. */
export function projectScopedQaPath(input: {
  projectId: string;
  collaborationProjectId?: string;
  threadId?: string;
}) {
  const params = new URLSearchParams({
    projectScope: input.collaborationProjectId?.trim() || input.projectId.trim(),
  });
  if (input.collaborationProjectId?.trim()) {
    params.set('collaborationProjectId', input.collaborationProjectId.trim());
  }
  params.set('projectId', input.projectId.trim());
  if (input.threadId?.trim()) params.set('threadId', input.threadId.trim());
  return `/qa-ops?${params.toString()}`;
}

export function workflowDetailPath(workflowThreadId: string) {
  return `/agent-ops/workflows/${encodeURIComponent(workflowThreadId)}`;
}
