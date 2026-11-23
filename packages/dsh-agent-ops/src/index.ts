import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-credentials';
import { defineTool } from '@deepseek-ai/dsh-tools';
import type { InferArgs, ParameterSchemaSpec } from '@deepseek-ai/dsh-tools';
import type {} from '@deepseek-ai/dsh-tools';
import type {} from '@deepseek-ai/dsh-user-approval';
import Schema from '@deepseek-ai/schemastery';
import type { Config as AgentOpsConfig } from './agent-ops-config.js';
import { AgentOpsApiClient } from './agent-ops-api-client.js';
import { AgentOpsRemoteService } from './agent-ops-remote.js';

declare module '@deepseek-ai/cordis' {
  interface Context {
    ragAgentOps: AgentOpsRemoteService;
  }
}

export { AgentOpsRemoteService } from './agent-ops-remote.js';
export interface Config extends AgentOpsConfig {}
export type * from './types.js';

export const name = '@rag-platform/dsh-agent-ops';
export const inject = ['tools', 'credentials', 'approval'] as const;

export const Config: Schema<AgentOpsConfig> = Schema.object({
  apiBaseUrl: Schema.string().default('http://localhost:3001/api/admin'),
  tokenRef: Schema.string().default('RAG_ADMIN_API_TOKEN'),
  timeoutMs: Schema.number().default(15000),
});

const WRITE_TOOLS = new Set([
  'rag_ops_workflow_start',
  'rag_ops_workflow_resume',
  'rag_ops_workflow_revise',
  'rag_ops_workflow_cancel',
  'rag_ops_task_delegate',
  'rag_ops_task_retry',
  'rag_ops_coding_task_submit',
  'rag_ops_coding_task_review',
  'rag_ops_coding_task_cancel',
  'rag_ops_coding_task_resume',
]);

function renderJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

function stringParameter(options: {
  required: true;
  enum?: readonly string[];
  description?: string;
}): {
  type: 'string';
  required: true;
  enum?: readonly string[];
  description?: string;
};
function stringParameter(options?: {
  required?: false;
  enum?: readonly string[];
  description?: string;
}): {
  type: 'string';
  enum?: readonly string[];
  description?: string;
};
function stringParameter(options: {
  required?: boolean;
  enum?: readonly string[];
  description?: string;
} = {}) {
  return {
    type: 'string' as const,
    ...(options.required ? { required: true as const } : {}),
    ...(options.enum ? { enum: options.enum } : {}),
    ...(options.description ? { description: options.description } : {}),
  };
}

function stringArrayParameter(required = false) {
  return {
    type: 'array' as const,
    items: { type: 'string' as const },
    ...(required ? { required: true as const } : {}),
  };
}

function taskTool<S extends ParameterSchemaSpec>(
  name: string,
  description: string,
  parameters: S,
  execute: (args: InferArgs<S>, signal: AbortSignal) => Promise<unknown>,
) {
  return defineTool({
    name,
    description,
    parameters,
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {
      return renderJson(await execute(args, exec.signal));
    },
  });
}

export function apply(ctx: Context, config: AgentOpsConfig): void {
  ctx.plugin(AgentOpsRemoteService, config);
  const client = new AgentOpsApiClient(ctx, config);
  const tools = [
    taskTool(
      'rag_ops_workflows_list',
      'List production workflows visible to the signed-in Admin API user.',
      {},
      async (_args, signal) => client.get('agent-ops/workflows', signal),
    ),
    taskTool(
      'rag_ops_workflow_get',
      'Read one production workflow, including its current stage and approval state.',
      { threadId: stringParameter({ required: true }) },
      async (args, signal) =>
        client.get(
          `agent-ops/workflows/${encodeURIComponent(args.threadId)}`,
          signal,
        ),
    ),
    taskTool(
      'rag_ops_workflow_start',
      'Start a production workflow. Use only user-provided scope and constraints; the backend owns role ordering and status transitions.',
      {
        requestId: stringParameter({ description: 'Optional UUID. Reuse the same value when retrying an uncertain request.' }),
        projectId: stringParameter({ required: true }),
        brief: stringParameter({ required: true }),
        roles: stringArrayParameter(),
        approvalMode: stringParameter({ enum: ['auto', 'required', 'risk_based'] }),
        approvalRoles: stringArrayParameter(),
        processType: stringParameter({ enum: ['sequential', 'hierarchical'] }),
      },
      async (args, signal) => {
        const requestId = args.requestId || globalThis.crypto.randomUUID();
        const result = await client.post(
          'agent-ops/workflows',
          { ...args, requestId },
          signal,
        );
        return { requestId, result };
      },
    ),
    taskTool(
      'rag_ops_workflow_resume',
      'Submit a human approval or rejection for a paused production workflow, then let the backend resume it.',
      {
        threadId: stringParameter({ required: true }),
        approval: stringParameter({ enum: ['approved', 'rejected'], required: true }),
        feedback: stringParameter(),
        rerunRoles: stringArrayParameter(),
      },
      async (args, signal) =>
        client.post(
          `agent-ops/workflows/${encodeURIComponent(args.threadId)}/resume`,
          {
            approval: args.approval,
            feedback: args.feedback,
            rerunRoles: args.rerunRoles,
          },
          signal,
        ),
    ),
    taskTool(
      'rag_ops_workflow_revise',
      'Revise a production workflow using the human feedback and optional supplemental materials.',
      {
        threadId: stringParameter({ required: true }),
        rerunRoles: stringArrayParameter(),
        supplementalMaterials: stringParameter(),
      },
      async (args, signal) =>
        client.post(
          `agent-ops/workflows/${encodeURIComponent(args.threadId)}/revise`,
          {
            rerunRoles: args.rerunRoles,
            supplementalMaterials: args.supplementalMaterials,
          },
          signal,
        ),
    ),
    taskTool(
      'rag_ops_workflow_cancel',
      'Cancel a production workflow at the user’s request.',
      {
        threadId: stringParameter({ required: true }),
        reason: stringParameter(),
      },
      async (args, signal) =>
        client.post(
          `agent-ops/workflows/${encodeURIComponent(args.threadId)}/cancel`,
          { reason: args.reason },
          signal,
        ),
    ),
    taskTool(
      'rag_ops_tasks_list',
      'List task records visible to the signed-in user, optionally scoped to one workflow thread.',
      { threadId: stringParameter() },
      async (args, signal) => {
        const query = args.threadId
          ? `?threadId=${encodeURIComponent(args.threadId)}`
          : '';
        return client.get(`agent-ops/tasks${query}`, signal);
      },
    ),
    taskTool(
      'rag_ops_task_events_list',
      'Read lifecycle events for a workflow, optionally scoped to one run. The backend defines the available event types and current task state.',
      {
        threadId: stringParameter({ required: true }),
        runId: stringParameter(),
      },
      async (args, signal) => {
        const query = new URLSearchParams({ threadId: args.threadId });
        if (args.runId) query.set('runId', args.runId);
        return client.get(`agent-ops/runtime-events?${query}`, signal);
      },
    ),
    taskTool(
      'rag_ops_task_delegate',
      'Create a child task in a production workflow. The parent task, role, dependencies, and execution status remain backend-owned.',
      {
        threadId: stringParameter({ required: true }),
        runId: stringParameter(),
        parentTaskId: stringParameter(),
        role: stringParameter({ required: true }),
        title: stringParameter({ required: true }),
        description: stringParameter({ required: true }),
        dependsOnTaskIds: stringArrayParameter(),
      },
      async (args, signal) =>
        client.post('agent-ops/tasks/delegate', args, signal),
    ),
    taskTool(
      'rag_ops_task_retry',
      'Retry a failed non-coding Agent Task. Coding Tasks must use their resume action.',
      { taskId: stringParameter({ required: true }) },
      async (args, signal) =>
        client.post(
          `agent-ops/tasks/${encodeURIComponent(args.taskId)}/retry`,
          {},
          signal,
        ),
    ),
    taskTool(
      'rag_ops_coding_task_submit',
      'Submit an asynchronous frontend, backend, or QA coding task for a workflow Artifact. Set parentTaskId to link a fix to the QA issue or a QA retest to the fix.',
      {
        threadId: stringParameter({ required: true }),
        artifactId: stringParameter({ required: true }),
        instruction: stringParameter({ required: true }),
        role: stringParameter({ enum: ['frontend', 'backend', 'qa'], required: true }),
        task: stringParameter({ enum: ['code', 'verify'], required: true }),
        parentTaskId: stringParameter(),
        requestId: stringParameter({ description: 'Optional UUID for idempotent retry; generated when omitted.' }),
      },
      async (args, signal) => {
        const requestId = args.requestId || globalThis.crypto.randomUUID();
        const result = await client.post(
          `agent-ops/workflows/${encodeURIComponent(args.threadId)}/workspace/coding-tasks`,
          {
            artifactId: args.artifactId,
            instruction: args.instruction,
            requestId,
            parentTaskId: args.parentTaskId,
            role: args.role,
            task: args.task,
          },
          signal,
        );
        return { requestId, result };
      },
    ),
    taskTool(
      'rag_ops_coding_task_get',
      'Read the Coding Task status, verification report, and linked task IDs.',
      {
        threadId: stringParameter({ required: true }),
        taskId: stringParameter({ required: true }),
      },
      async (args, signal) =>
        client.get(
          `agent-ops/workflows/${encodeURIComponent(args.threadId)}/workspace/coding-tasks/${encodeURIComponent(args.taskId)}`,
          signal,
        ),
    ),
    taskTool(
      'rag_ops_coding_task_review',
      'Record an explicit human review decision for a completed Coding Task or QA verification result.',
      {
        threadId: stringParameter({ required: true }),
        taskId: stringParameter({ required: true }),
        decision: stringParameter({ enum: ['approved', 'rejected'], required: true }),
        comment: stringParameter(),
        remediationTaskId: stringParameter(),
        reviewId: stringParameter({ description: 'Optional UUID for idempotent retry; generated when omitted.' }),
      },
      async (args, signal) => {
        const reviewId = args.reviewId || globalThis.crypto.randomUUID();
        const result = await client.post(
          `agent-ops/workflows/${encodeURIComponent(args.threadId)}/workspace/coding-tasks/${encodeURIComponent(args.taskId)}/review`,
          {
            reviewId,
            decision: args.decision,
            comment: args.comment,
            remediationTaskId: args.remediationTaskId,
          },
          signal,
        );
        return { reviewId, result };
      },
    ),
    taskTool(
      'rag_ops_coding_task_cancel',
      'Cancel an active Coding Task at the user’s request.',
      {
        threadId: stringParameter({ required: true }),
        taskId: stringParameter({ required: true }),
        reason: stringParameter(),
      },
      async (args, signal) =>
        client.post(
          `agent-ops/workflows/${encodeURIComponent(args.threadId)}/workspace/coding-tasks/${encodeURIComponent(args.taskId)}/cancel`,
          { reason: args.reason },
          signal,
        ),
    ),
    taskTool(
      'rag_ops_coding_task_resume',
      'Resume a failed or blocked Coding Task using the backend checkpoint.',
      {
        threadId: stringParameter({ required: true }),
        taskId: stringParameter({ required: true }),
      },
      async (args, signal) =>
        client.post(
          `agent-ops/workflows/${encodeURIComponent(args.threadId)}/workspace/coding-tasks/${encodeURIComponent(args.taskId)}/resume`,
          {},
          signal,
        ),
    ),
  ];

  ctx.effect(() => {
    const disposeTools = tools.map((tool) => ctx.tools.register(tool));
    const disposeApproval = ctx.on('tools/pre-execute', async (exec, next) => {
      if (!WRITE_TOOLS.has(exec.name)) return next();
      const target = getTargetId(exec.arguments);
      return {
        kind: 'ask' as const,
        reason: `User confirmation required for ${exec.name} on ${target}.`,
        displayReason: {
          en: `Allow this task lifecycle action? ${exec.name} · ${target}`,
          'zh-CN': `确认执行任务操作：${exec.name} · ${target}`,
        },
      };
    });
    return () => {
      disposeApproval();
      for (const dispose of disposeTools.reverse()) dispose();
    };
  }, 'RAG production workflow tools');
}

function getTargetId(args: unknown): string {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return 'new task';
  const values = args as Record<string, unknown>;
  if (typeof values.threadId === 'string') return values.threadId;
  if (typeof values.taskId === 'string') return values.taskId;
  return 'new task';
}
