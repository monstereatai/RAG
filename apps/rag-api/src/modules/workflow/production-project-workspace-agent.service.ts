import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { LlmProvider } from '../../providers/llm/llm.provider';
import { AgentLoopService } from '../agent-loop/agent-loop.service';
import type {
  AgentLoopDecision,
  AgentLoopInput,
  AgentLoopStatus,
} from '../agent-loop/agent-loop.types';
import { ProductionProjectWorkspaceService } from './production-project-workspace.service';
import { getPromptMetadata } from '../../rag/prompts/prompt-registry';
import { buildProductionProjectWorkspaceAgentPrompt } from './production-project-workspace-agent.prompts';

const workspaceActionTypes = [
  'command',
  'start_dev_server',
  'stop_dev_server',
  'complete',
] as const;
const workspaceActionSchema = z.object({
  // 部分 OpenAI 兼容模型会把动作字段命名为 type；两种写法都接受，稍后统一归一化。
  action: z.enum(workspaceActionTypes).optional(),
  type: z.enum(workspaceActionTypes).optional(),
  command: z.string().max(2_000).optional(),
  timeoutSeconds: z.number().int().min(1).max(240).optional(),
  port: z.number().int().min(1_024).max(65_535).optional(),
  serverCommand: z.string().max(500).optional(),
  summary: z.string().max(2_000).optional(),
});

type WorkspaceActionType = (typeof workspaceActionTypes)[number];
type WorkspaceAction = {
  action: WorkspaceActionType;
  command?: string;
  timeoutSeconds?: number;
  port?: number;
  serverCommand?: string;
  summary: string;
};

function rawText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((item) => {
      if (typeof item === 'string') return item;
      if (item && typeof item === 'object' && 'text' in item) {
        const text = (item as { text?: unknown }).text;
        return typeof text === 'string' ? text : '';
      }
      return '';
    })
    .join('');
}

/**
 * jsonMode 下部分兼容模型会在 JSON 前后附加说明文字。只提取第一个完整
 * JSON 对象，后续动作仍需通过 action/type 校验；不从自然语言推断权限。
 */
function extractJsonObject(content: unknown): Record<string, unknown> | null {
  const text = rawText(content).trim();
  if (!text) return null;
  const start = text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          const value: unknown = JSON.parse(text.slice(start, index + 1));
          return value && typeof value === 'object' && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : null;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}
type WorkspaceAgentEvent = {
  action: WorkspaceAction['action'];
  command: string;
  exitCode: number;
  detail: string;
  output: string;
};
type WorkspaceAgentState = {
  role: 'frontend' | 'backend';
  instruction: string;
  events: WorkspaceAgentEvent[];
};
type WorkspaceAgentOutput = {
  summary: string;
  status: AgentLoopStatus;
  steps: Array<{ command: string; exitCode: number; output: string }>;
  toolCalls: number;
};
type WorkspaceActionResult = {
  action: WorkspaceAction['action'];
  command: string;
  exitCode: number;
  detail: string;
  output: string;
};

const MAX_AGENT_STEPS = 10;
const MAX_AGENT_TOOL_CALLS = 8;
const AGENT_TIMEOUT_MS = 8 * 60 * 1_000;
const EVENT_OUTPUT_LIMIT = 2_500;

@Injectable()
export class ProductionProjectWorkspaceAgentService {
  private readonly logger = new Logger(
    ProductionProjectWorkspaceAgentService.name,
  );

  constructor(
    private readonly llmProvider: LlmProvider,
    private readonly agentLoop: AgentLoopService,
    private readonly workspace: ProductionProjectWorkspaceService,
  ) {}

  async run(
    threadId: string,
    userId: string,
    tenantId: string | undefined,
    artifactId: string,
    instruction: string,
    options?: {
      runId?: string;
      taskId?: string;
      resume?: boolean;
      role?: 'frontend' | 'backend';
      strictRole?: boolean;
    },
  ): Promise<WorkspaceAgentOutput> {
    if (
      !this.workspace.isWorkspaceTaskLeaseActive(threadId, userId, tenantId)
    ) {
      return this.workspace.withWorkspaceTaskLease(
        threadId,
        userId,
        tenantId,
        () =>
          this.run(
            threadId,
            userId,
            tenantId,
            artifactId,
            instruction,
            options,
          ),
      );
    }
    const normalizedInstruction = instruction.trim();
    if (!normalizedInstruction || normalizedInstruction.length > 4_000) {
      throw new BadRequestException('instruction must be 1–4000 characters');
    }

    const role = options?.role ?? 'frontend';
    if (options?.resume) {
      await this.workspace.assertWorkspaceReady(
        threadId,
        userId,
        tenantId,
        artifactId,
        role,
        'code',
        options?.strictRole ?? false,
      );
    } else {
      await this.workspace.startWorkspace(
        threadId,
        userId,
        tenantId,
        artifactId,
        role,
        'code',
        options?.strictRole ?? false,
      );
    }

    const runId = options?.runId ?? randomUUID();
    const loopInput: AgentLoopInput<WorkspaceAgentState, WorkspaceAgentOutput> =
      {
        threadId,
        runId,
        taskId: options?.taskId,
        actor: 'production-workspace-agent',
        tenantId,
        initialState: { role, instruction: normalizedInstruction, events: [] },
        maxSteps: MAX_AGENT_STEPS,
        maxToolCalls: MAX_AGENT_TOOL_CALLS,
        timeoutMs: AGENT_TIMEOUT_MS,
        decide: async (state, { signal }) => {
          const messages = [
            {
              role: 'system',
              content: buildProductionProjectWorkspaceAgentPrompt(
                MAX_AGENT_TOOL_CALLS,
                role,
              ),
            },
            {
              role: 'user',
              content: `执行岗位：${state.role}\n用户任务：\n${
                state.instruction
              }\n\n最近执行记录：\n${this.historyText(
                state.events,
              )}\n\n请输出下一步动作。若还没有查看项目结构或 package scripts，应先查看。`,
            },
          ];
          const structuredResponse = await this.llmProvider
            .getAgenticModel()
            .withStructuredOutput(workspaceActionSchema, {
              method: 'jsonMode',
              includeRaw: true,
            })
            .invoke(messages, {
              signal,
              metadata: getPromptMetadata('workflow.workspace_agent'),
            });
          let decision =
            structuredResponse &&
            typeof structuredResponse === 'object' &&
            'parsed' in structuredResponse
              ? structuredResponse.parsed
              : structuredResponse;
          const rawContent =
            structuredResponse &&
            typeof structuredResponse === 'object' &&
            'raw' in structuredResponse
              ? (structuredResponse.raw as { content?: unknown })?.content
              : undefined;
          type ActionEnvelope = {
            action?: WorkspaceActionType;
            type?: WorkspaceActionType;
          };
          const rawAction = extractJsonObject(rawContent);
          if (
            !(decision as ActionEnvelope | null)?.action &&
            !(decision as ActionEnvelope | null)?.type &&
            rawAction
          ) {
            decision = rawAction;
          }
          const actionType =
            (decision as { action?: WorkspaceActionType })?.action ??
            (decision as { type?: WorkspaceActionType })?.type;
          if (!actionType) {
            const parsedKeys =
              decision && typeof decision === 'object'
                ? Object.keys(decision).slice(0, 10).join(',')
                : typeof decision;
            this.logger.warn(
              `workspace agent response missing action/type: parsedKeys=${parsedKeys} rawChars=${rawText(rawContent).length}`,
            );
          }
          if (!actionType) {
            return {
              type: 'blocked',
              reason: 'workspace agent returned no action',
            } satisfies AgentLoopDecision<
              WorkspaceAgentState,
              WorkspaceAgentOutput
            >;
          }
          if (actionType === 'complete') {
            return {
              type: 'complete',
              output: {
                summary:
                  decision.summary?.trim() || 'workspace agent completed',
                status: 'completed',
                steps: state.events.map(({ command, exitCode, output }) => ({
                  command,
                  exitCode,
                  output,
                })),
                toolCalls: state.events.length,
              },
              reason: 'workspace agent completed the user request',
            } satisfies AgentLoopDecision<
              WorkspaceAgentState,
              WorkspaceAgentOutput
            >;
          }

          if (actionType === 'command' && !decision.command?.trim()) {
            return {
              type: 'blocked',
              reason: 'workspace agent returned an empty command',
            } satisfies AgentLoopDecision<
              WorkspaceAgentState,
              WorkspaceAgentOutput
            >;
          }
          if (
            actionType === 'start_dev_server' &&
            (!decision.port || decision.port < 1_024 || decision.port > 65_535)
          ) {
            return {
              type: 'blocked',
              reason:
                'workspace agent returned an invalid development server port',
            } satisfies AgentLoopDecision<
              WorkspaceAgentState,
              WorkspaceAgentOutput
            >;
          }

          const action: WorkspaceAction = {
            action: actionType,
            command: decision.command,
            timeoutSeconds: decision.timeoutSeconds,
            port: decision.port,
            serverCommand: decision.serverCommand,
            summary: decision.summary?.trim() || '',
          };
          const idempotencyKey = createHash('sha256')
            .update(
              `${threadId}\0${userId}\0${runId}\0${state.role}\0${state.events.length}`,
            )
            .digest('hex');
          return {
            type: 'tool',
            name: 'workspace_agent_command',
            mode: 'production',
            role: state.role,
            ownerUserId: userId,
            approvalPolicy: 'auto',
            allowedToolNames: ['workspace_agent_command'],
            input: {
              action: action.action,
              command: action.command,
              port: action.port,
              serverCommand: action.serverCommand,
            },
            idempotencyKey,
            sideEffect: true,
            preserveFullOutput: true,
            execute: async (signal) =>
              this.executeAction(threadId, userId, tenantId, action, signal),
            reduce: (current, output) => ({
              ...current,
              events: [
                ...current.events,
                this.toEvent(output as WorkspaceActionResult),
              ].slice(-MAX_AGENT_TOOL_CALLS),
            }),
          } satisfies AgentLoopDecision<
            WorkspaceAgentState,
            WorkspaceAgentOutput
          >;
        },
      };
    const result = options?.resume
      ? await this.agentLoop.resume<WorkspaceAgentState, WorkspaceAgentOutput>(
          loopInput,
        )
      : await this.agentLoop.run<WorkspaceAgentState, WorkspaceAgentOutput>(
          loopInput,
        );

    if (result.output) return result.output;
    return {
      summary: result.terminationReason,
      status: result.status,
      steps: result.state.events.map(({ command, exitCode, output }) => ({
        command,
        exitCode,
        output,
      })),
      toolCalls: result.toolCalls,
    };
  }

  async runWithExecutionOptions(
    threadId: string,
    userId: string,
    tenantId: string | undefined,
    artifactId: string,
    instruction: string,
    options: {
      runId: string;
      taskId: string;
      resume: boolean;
      role?: 'frontend' | 'backend';
      strictRole?: boolean;
    },
  ): Promise<WorkspaceAgentOutput> {
    return this.run(
      threadId,
      userId,
      tenantId,
      artifactId,
      instruction,
      options,
    );
  }

  async assertCanResume(
    threadId: string,
    userId: string,
    tenantId: string | undefined,
    artifactId: string,
    instruction: string,
    options: {
      runId: string;
      taskId: string;
      role?: 'frontend' | 'backend';
      strictRole?: boolean;
    },
  ): Promise<void> {
    const normalizedInstruction = instruction.trim();
    if (!normalizedInstruction || normalizedInstruction.length > 4_000) {
      throw new BadRequestException('instruction must be 1–4000 characters');
    }
    await this.workspace.assertWorkspaceReady(
      threadId,
      userId,
      tenantId,
      artifactId,
      options.role ?? 'frontend',
      'code',
      options.strictRole ?? false,
    );
    await this.agentLoop.assertCanResume({
      threadId,
      runId: options.runId,
      taskId: options.taskId,
      actor: 'production-workspace-agent',
      tenantId,
      initialState: {
        role: options.role ?? 'frontend',
        instruction: normalizedInstruction,
        events: [],
      },
      maxSteps: MAX_AGENT_STEPS,
      maxToolCalls: MAX_AGENT_TOOL_CALLS,
      timeoutMs: AGENT_TIMEOUT_MS,
      decide: () => ({ type: 'blocked', reason: 'resume preflight only' }),
    });
  }

  private async executeAction(
    threadId: string,
    userId: string,
    tenantId: string | undefined,
    action: WorkspaceAction,
    signal?: AbortSignal,
  ): Promise<WorkspaceActionResult> {
    if (action.action === 'command') {
      const result = await this.workspace.runCommand(
        threadId,
        userId,
        tenantId,
        action.command!.trim(),
        action.timeoutSeconds ?? 120,
        signal,
      );
      return {
        action: action.action,
        command: action.command!.trim(),
        exitCode: result.exitCode ?? -1,
        detail: `exitCode=${result.exitCode ?? 'unknown'}, timedOut=${
          result.timedOut
        }`,
        output: result.output,
      };
    }
    if (action.action === 'start_dev_server') {
      const result = await this.workspace.startDevServer(
        threadId,
        userId,
        tenantId,
        { port: action.port!, command: action.serverCommand },
      );
      return {
        action: action.action,
        command:
          action.serverCommand ?? `start dev server on port ${result.port}`,
        exitCode: 0,
        detail: `port=${result.port}, status=${result.status}`,
        output: result.commandId,
      };
    }
    if (action.action === 'stop_dev_server') {
      const result = await this.workspace.stopDevServer(
        threadId,
        userId,
        tenantId,
      );
      return {
        action: action.action,
        command: 'stop dev server',
        exitCode: result.stopped ? 0 : -1,
        detail: `stopped=${result.stopped}`,
        output: '',
      };
    }
    return {
      action: action.action,
      command: '',
      exitCode: 0,
      detail: action.summary,
      output: '',
    };
  }

  private toEvent(result: WorkspaceActionResult): WorkspaceAgentEvent {
    return {
      action: result.action,
      command: result.command.slice(0, 2_000),
      exitCode: result.exitCode,
      detail: result.detail.slice(0, 500),
      output: result.output.slice(0, EVENT_OUTPUT_LIMIT),
    };
  }

  private historyText(events: WorkspaceAgentEvent[]): string {
    if (!events.length) return '尚无命令执行记录';
    return events
      .map(
        (event, index) =>
          `${index + 1}. ${event.action}: ${event.detail}\n命令：${
            event.command
          }\n${event.output}`,
      )
      .join('\n\n')
      .slice(-20_000);
  }
}
