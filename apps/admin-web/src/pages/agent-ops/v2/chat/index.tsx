import '@ant-design/x-markdown/es/XMarkdown/index.css';
import {
  CheckOutlined,
  DeleteOutlined,
  SendOutlined,
  StopOutlined,
} from '@ant-design/icons';
import { XMarkdown } from '@ant-design/x-markdown';
import {
  Alert,
  Button,
  Card,
  Empty,
  Input,
  message,
  Popconfirm,
  Space,
  Spin,
  Tag,
  Typography,
} from 'antd';
import React from 'react';
import { agentOpsNav, ModulePage } from '@/components/AdminShell';
import {
  cancelV2Run,
  getV2Capabilities,
  getV2Run,
  resumeV2Run,
  startV2Run,
  type V2Capabilities,
  type V2RunRecord,
  type V2RunStatus,
} from '../service';
import './style.less';

const CHAT_STORAGE_KEY = 'agent-runtime-v2-chat-session';
const MAX_STORED_MESSAGES = 24;
const MAX_HISTORY_CHARS = 8_000;
const activeRunStatuses: V2RunStatus[] = [
  'queued',
  'running',
  'waiting_approval',
];

type ChatMessageStatus = V2RunStatus | 'done' | 'error';

interface V2ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  status?: ChatMessageStatus;
  runId?: string;
  references?: Array<Record<string, unknown>>;
}

const statusLabel: Record<V2RunStatus, string> = {
  queued: '排队中',
  running: '运行中',
  waiting_approval: '等待审批',
  blocked: '已阻塞',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
};

const statusColor: Record<V2RunStatus, string> = {
  queued: 'blue',
  running: 'processing',
  waiting_approval: 'orange',
  blocked: 'gold',
  completed: 'success',
  failed: 'error',
  cancelled: 'default',
};

function objectRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function loadChatMessages(): V2ChatMessage[] {
  if (typeof window === 'undefined') return [];
  try {
    const parsed = JSON.parse(
      window.sessionStorage.getItem(CHAT_STORAGE_KEY) ?? '[]',
    );
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is V2ChatMessage =>
          item &&
          typeof item.id === 'string' &&
          (item.role === 'user' || item.role === 'assistant') &&
          typeof item.content === 'string',
      )
      .slice(-MAX_STORED_MESSAGES);
  } catch {
    return [];
  }
}

function buildConversationHistory(messages: V2ChatMessage[]) {
  const turns = messages
    .filter(
      (item) =>
        item.role === 'user' ||
        (item.role === 'assistant' && item.status === 'done'),
    )
    .slice(-8)
    .map(
      (item) => `${item.role === 'user' ? '用户' : '助手'}：${item.content}`,
    );
  return turns.join('\n\n').slice(-MAX_HISTORY_CHARS);
}

function runAnswer(run: V2RunRecord): string {
  const result = objectRecord(run.result);
  if (typeof result?.summary === 'string' && result.summary.trim()) {
    return result.summary;
  }
  const orderedStates = [...(run.plan?.tasks ?? [])]
    .reverse()
    .map((task) => run.taskStates?.[task.taskId])
    .filter((state) => state?.artifactId);
  for (const state of orderedStates) {
    const artifactId = state?.artifactId;
    if (!artifactId) continue;
    const artifact = objectRecord(run.artifacts?.[artifactId]);
    const content = objectRecord(artifact?.content);
    const summary = content?.summary ?? content?.answer;
    if (typeof summary === 'string' && summary.trim()) return summary;
  }
  return 'V2 Run 已完成，但没有返回可展示的文本结果。';
}

function runReferences(run: V2RunRecord): Array<Record<string, unknown>> {
  const references: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();
  for (const artifact of Object.values(run.artifacts ?? {})) {
    const content = objectRecord(artifact.content);
    if (!Array.isArray(content?.references)) continue;
    for (const item of content.references) {
      const reference = objectRecord(item);
      if (!reference) continue;
      const key = String(
        reference.id ??
          reference.docId ??
          reference.filename ??
          reference.title ??
          reference.name ??
          JSON.stringify(reference),
      );
      if (seen.has(key)) continue;
      seen.add(key);
      references.push(reference);
    }
  }
  return references.slice(0, 12);
}

function formatMessageTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

function stateStatus(run: V2RunRecord): ChatMessageStatus {
  return run.status === 'completed' ? 'done' : run.status;
}

function statusText(status?: ChatMessageStatus) {
  if (!status) return '';
  if (status === 'done') return statusLabel.completed;
  if (status === 'error') return '请求失败';
  return statusLabel[status];
}

function runProgressText(run: V2RunRecord): string {
  switch (run.status) {
    case 'queued':
      return '已提交给 V2，等待调度。';
    case 'running':
      return 'V2 正在执行计划中的任务，状态会自动更新。';
    case 'waiting_approval':
      return '计划中的任务等待审批，请检查运行计划后批准或驳回。';
    case 'blocked':
      return run.error || run.failureAttribution || 'Run 已阻塞。';
    case 'failed':
      return run.error || run.failureAttribution || 'V2 Run 执行失败。';
    case 'cancelled':
      return run.cancellationReason || 'V2 Run 已取消。';
    case 'completed':
      return runAnswer(run);
    default:
      return '正在读取 V2 Run 状态。';
  }
}

const V2ChatPage: React.FC = () => {
  const [messages, setMessages] =
    React.useState<V2ChatMessage[]>(loadChatMessages);
  const [draft, setDraft] = React.useState('');
  const [projectId, setProjectId] = React.useState('');
  const [artifactId, setArtifactId] = React.useState('');
  const [capabilities, setCapabilities] = React.useState<V2Capabilities | null>(
    null,
  );
  const [capabilityError, setCapabilityError] = React.useState('');
  const [sending, setSending] = React.useState(false);
  const [actionLoading, setActionLoading] = React.useState(false);
  const [latestRun, setLatestRun] = React.useState<V2RunRecord | null>(null);
  const bottomRef = React.useRef<HTMLDivElement>(null);

  const trackedMessage = [...messages]
    .reverse()
    .find((item) => item.role === 'assistant' && item.runId);
  const trackedMessageId = trackedMessage?.id;
  const trackedRunId = trackedMessage?.runId;
  const trackedStatus = trackedMessage?.status;
  const runBusy = Boolean(
    trackedStatus && activeRunStatuses.includes(trackedStatus as V2RunStatus),
  );
  const isBusy = sending || runBusy;

  React.useEffect(() => {
    try {
      window.sessionStorage.setItem(
        CHAT_STORAGE_KEY,
        JSON.stringify(messages.slice(-MAX_STORED_MESSAGES)),
      );
    } catch {
      // Keep the active conversation usable if session storage is unavailable.
    }
  }, [messages]);

  React.useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages]);

  React.useEffect(() => {
    let cancelled = false;
    void getV2Capabilities()
      .then((result) => {
        if (!cancelled) setCapabilities(result);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setCapabilityError(
            error instanceof Error ? error.message : 'V2 能力读取失败',
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    if (!trackedRunId || !trackedMessageId) return undefined;
    let disposed = false;
    const refresh = async () => {
      try {
        const run = await getV2Run(trackedRunId);
        if (disposed) return;
        setLatestRun(run);
        const nextStatus = stateStatus(run);
        setMessages((current) =>
          current.map((item) =>
            item.id === trackedMessageId
              ? {
                  ...item,
                  status: nextStatus,
                  content: runProgressText(run),
                  references:
                    run.status === 'completed' ? runReferences(run) : [],
                }
              : item,
          ),
        );
      } catch (error) {
        if (disposed) return;
        const detail =
          error instanceof Error ? error.message : 'V2 Run 读取失败';
        setMessages((current) =>
          current.map((item) =>
            item.id === trackedMessageId
              ? {
                  ...item,
                  status: 'error',
                  content: `读取 V2 Run 失败：${detail}`,
                }
              : item,
          ),
        );
      }
    };
    void refresh();
    const timer = runBusy
      ? window.setInterval(() => void refresh(), 2500)
      : undefined;
    return () => {
      disposed = true;
      if (timer) window.clearInterval(timer);
    };
  }, [trackedMessageId, trackedRunId, runBusy]);

  const handleSend = async () => {
    const objective = draft.trim();
    if (!objective || isBusy) return;
    if (!capabilities?.enabled) {
      message.warning('Agent Orchestration V2 当前不可用');
      return;
    }
    const now = new Date().toISOString();
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const assistantId = `${id}-assistant`;
    const nextUserMessage: V2ChatMessage = {
      id,
      role: 'user',
      content: objective,
      createdAt: now,
    };
    const assistantMessage: V2ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '正在提交给 Agent Runtime V2…',
      createdAt: new Date().toISOString(),
      status: 'queued',
    };
    const history = buildConversationHistory(messages);
    setMessages((current) =>
      [...current, nextUserMessage, assistantMessage].slice(
        -MAX_STORED_MESSAGES,
      ),
    );
    setDraft('');
    setSending(true);
    setLatestRun(null);
    try {
      const started = await startV2Run({
        objective,
        context: {
          ...(history ? { conversationHistory: history } : {}),
          ...(projectId.trim() ? { projectId: projectId.trim() } : {}),
          ...(artifactId.trim() ? { artifactId: artifactId.trim() } : {}),
        },
        options: {
          planningMode: 'auto',
          allowDynamicReplanning: true,
          approvalMode: 'policy',
        },
      });
      setMessages((current) =>
        current.map((item) =>
          item.id === assistantId
            ? {
                ...item,
                runId: started.runId,
                status: started.status,
                content: 'V2 Run 已创建，正在调度任务。',
              }
            : item,
        ),
      );
      message.success(`V2 Run 已启动：${started.runId.slice(0, 8)}`);
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'V2 Run 启动失败';
      setMessages((current) =>
        current.map((item) =>
          item.id === assistantId
            ? {
                ...item,
                status: 'error',
                content: `V2 Run 启动失败：${detail}`,
              }
            : item,
        ),
      );
    } finally {
      setSending(false);
    }
  };

  const handleNewChat = () => {
    setMessages([]);
    setLatestRun(null);
    setDraft('');
    window.sessionStorage.removeItem(CHAT_STORAGE_KEY);
  };

  const handleApproval = async (approval: 'approved' | 'rejected') => {
    if (!trackedRunId || !trackedMessageId) return;
    setActionLoading(true);
    try {
      await resumeV2Run(trackedRunId, {
        approval,
        feedback:
          approval === 'rejected' ? '用户在 V2 Chat 中驳回该任务' : undefined,
      });
      setMessages((current) =>
        current.map((item) =>
          item.id === trackedMessageId
            ? {
                ...item,
                status: 'queued',
                content: '审批已提交，V2 正在继续运行。',
              }
            : item,
        ),
      );
    } catch (error) {
      message.error(error instanceof Error ? error.message : '审批操作失败');
    } finally {
      setActionLoading(false);
    }
  };

  const handleCancel = async () => {
    if (!trackedRunId) return;
    setActionLoading(true);
    try {
      await cancelV2Run(trackedRunId, '由 V2 Chat 页面取消');
      message.success('已提交取消指令');
    } catch (error) {
      message.error(
        error instanceof Error ? error.message : '取消 V2 Run 失败',
      );
    } finally {
      setActionLoading(false);
    }
  };

  const taskStates = latestRun
    ? latestRun.plan.tasks.map((task) => latestRun.taskStates[task.taskId])
    : [];

  return (
    <ModulePage activeKey="v2-chat" navItems={agentOpsNav} title="Agent 运营">
      <div className="agent-v2-chat-page">
        <header className="agent-v2-chat-header">
          <div>
            <div className="agent-v2-chat-eyebrow">AGENT RUNTIME / V2</div>
            <h1>V2 对话</h1>
            <p>
              每条消息都会创建独立 V2 Run，并经过 V2 路由、计划校验和 DAG
              调度。对话上下文随请求进入 V2，不影响现有 Chat / RAG 链路。
            </p>
          </div>
          <Popconfirm
            title="开始新对话？"
            description="当前标签页中的 V2 对话记录将被清除。"
            okText="清除记录"
            cancelText="返回"
            disabled={!messages.length || isBusy}
            onConfirm={handleNewChat}
          >
            <Button
              disabled={!messages.length || isBusy}
              icon={<DeleteOutlined />}
            >
              新建对话
            </Button>
          </Popconfirm>
        </header>

        {capabilityError ? (
          <Alert
            showIcon
            type="error"
            message="V2 服务不可用"
            description={capabilityError}
          />
        ) : null}
        {capabilities && !capabilities.enabled ? (
          <Alert
            showIcon
            type="warning"
            message="Agent Orchestration V2 当前已关闭"
            description="请启用 V2 后再发送消息。默认 Chat / RAG 入口仍保持原样。"
          />
        ) : null}

        <div className="agent-v2-chat-layout">
          <section className="agent-v2-chat-panel">
            <div aria-live="polite" className="agent-v2-chat-messages">
              {messages.length ? (
                messages.map((item) => (
                  <article
                    className={`agent-v2-chat-message ${item.role === 'user' ? 'is-user' : 'is-assistant'}`}
                    key={item.id}
                  >
                    <div aria-hidden="true" className="agent-v2-chat-avatar">
                      {item.role === 'user' ? '我' : 'V2'}
                    </div>
                    <div className="agent-v2-chat-message-body">
                      <div className="agent-v2-chat-message-meta">
                        <strong>
                          {item.role === 'user' ? '你' : 'Agent V2'}
                        </strong>
                        <span>{formatMessageTime(item.createdAt)}</span>
                        {item.status ? (
                          <Tag
                            color={
                              item.status === 'done'
                                ? statusColor.completed
                                : item.status === 'error'
                                  ? statusColor.failed
                                  : statusColor[item.status]
                            }
                          >
                            {statusText(item.status)}
                          </Tag>
                        ) : null}
                      </div>
                      <div className="agent-v2-chat-bubble">
                        {item.role === 'assistant' ? (
                          <XMarkdown
                            className="agent-v2-chat-markdown"
                            content={item.content}
                            escapeRawHtml
                            openLinksInNewTab
                            paragraphTag="div"
                          />
                        ) : (
                          <p>{item.content}</p>
                        )}
                        {item.role === 'assistant' &&
                        item.status &&
                        activeRunStatuses.includes(
                          item.status as V2RunStatus,
                        ) ? (
                          <div className="agent-v2-chat-running">
                            <Spin size="small" />
                            <span>
                              {item.runId
                                ? `Run ${item.runId.slice(0, 8)}`
                                : '等待 Run 创建'}
                            </span>
                          </div>
                        ) : null}
                        {item.references?.length ? (
                          <details className="agent-v2-chat-references">
                            <summary>
                              引用来源（{item.references.length}）
                            </summary>
                            <ul>
                              {item.references.map((reference) => {
                                const referenceKey = String(
                                  reference.id ??
                                    reference.docId ??
                                    reference.filename ??
                                    reference.title ??
                                    reference.name ??
                                    JSON.stringify(reference),
                                );
                                const name = String(
                                  reference.title ??
                                    reference.filename ??
                                    reference.name ??
                                    reference.id ??
                                    reference.source ??
                                    reference.uri ??
                                    referenceKey,
                                );
                                return <li key={referenceKey}>{name}</li>;
                              })}
                            </ul>
                          </details>
                        ) : null}
                        {item.id === trackedMessageId &&
                        item.status === 'waiting_approval' ? (
                          <Space className="agent-v2-chat-actions" wrap>
                            <Button
                              icon={<CheckOutlined />}
                              loading={actionLoading}
                              size="small"
                              type="primary"
                              onClick={() => void handleApproval('approved')}
                            >
                              批准并继续
                            </Button>
                            <Button
                              danger
                              loading={actionLoading}
                              size="small"
                              onClick={() => void handleApproval('rejected')}
                            >
                              驳回
                            </Button>
                          </Space>
                        ) : null}
                        {item.id === trackedMessageId && runBusy ? (
                          <Popconfirm
                            title="取消当前 V2 Run？"
                            okText="确认取消"
                            cancelText="返回"
                            onConfirm={() => void handleCancel()}
                          >
                            <Button
                              className="agent-v2-chat-actions"
                              danger
                              icon={<StopOutlined />}
                              loading={actionLoading}
                              size="small"
                            >
                              取消运行
                            </Button>
                          </Popconfirm>
                        ) : null}
                      </div>
                    </div>
                  </article>
                ))
              ) : (
                <div className="agent-v2-chat-welcome">
                  <div className="agent-v2-chat-welcome-icon">V2</div>
                  <Typography.Title level={3}>
                    开始一段 V2 对话
                  </Typography.Title>
                  <Typography.Paragraph>
                    发送问题后，V2 会为这一轮创建独立
                    Run。复杂任务可以生成多任务计划；后续消息会带上最近的对话上下文。
                  </Typography.Paragraph>
                  <div className="agent-v2-chat-prompts">
                    {[
                      '帮我总结一下当前知识库中关于 Agent 编排的主要观点。',
                      '比较两种方案的优缺点，并列出需要验证的风险。',
                      '把这个问题拆解成几步，先给我一个可执行计划。',
                    ].map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => setDraft(prompt)}
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div ref={bottomRef} />
            </div>

            <div className="agent-v2-chat-composer">
              <div className="agent-v2-chat-context">
                <Input
                  aria-label="Workflow 项目 ID"
                  disabled={isBusy || !capabilities?.enabled}
                  placeholder="项目 ID（Workflow 可选）"
                  value={projectId}
                  onChange={(event) => setProjectId(event.target.value)}
                />
                <Input
                  aria-label="Coding Task 产物 ID"
                  disabled={isBusy || !capabilities?.enabled}
                  placeholder="产物 ID（Coding Task 可选）"
                  value={artifactId}
                  onChange={(event) => setArtifactId(event.target.value)}
                />
              </div>
              <Input.TextArea
                aria-label="发送给 Agent V2 的消息"
                autoSize={{ minRows: 2, maxRows: 6 }}
                maxLength={8000}
                placeholder={
                  isBusy
                    ? '等待当前 V2 Run 完成后再发送…'
                    : '给 Agent V2 发送消息，Enter 发送，Shift + Enter 换行'
                }
                showCount
                value={draft}
                disabled={isBusy || !capabilities?.enabled}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (
                    event.key === 'Enter' &&
                    !event.shiftKey &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault();
                    void handleSend();
                  }
                }}
              />
              <div className="agent-v2-chat-composer-footer">
                <span>
                  {isBusy
                    ? '当前对话正在执行 V2 Run'
                    : '自动规划 · 默认预算 · V2 独立入口'}
                </span>
                <Button
                  disabled={!draft.trim() || isBusy || !capabilities?.enabled}
                  icon={<SendOutlined />}
                  loading={sending}
                  type="primary"
                  onClick={() => void handleSend()}
                >
                  发送
                </Button>
              </div>
            </div>
          </section>

          <aside className="agent-v2-chat-inspector">
            <Card title="V2 Runtime" size="small">
              <div className="agent-v2-inspector-stats">
                <div>
                  <span>入口</span>
                  <strong>{capabilities?.entryVersion ?? 'v2'}</strong>
                </div>
                <div>
                  <span>调度能力</span>
                  <strong>
                    {capabilities?.orchestration?.join(' · ') ?? '加载中'}
                  </strong>
                </div>
                <div>
                  <span>Executor</span>
                  <strong>
                    {capabilities?.executors
                      ?.map((item) => item.id)
                      .join(' · ') ?? '加载中'}
                  </strong>
                </div>
                <div>
                  <span>默认入口</span>
                  <strong>{capabilities?.defaultEntry ?? 'v1'}</strong>
                </div>
              </div>
            </Card>

            <Card title="当前 Run" size="small">
              {latestRun ? (
                <div className="agent-v2-inspector-run">
                  <div className="agent-v2-inspector-run-id">
                    <Typography.Text type="secondary">Run ID</Typography.Text>
                    <Typography.Text copyable={{ text: latestRun.runId }}>
                      {latestRun.runId}
                    </Typography.Text>
                  </div>
                  <Tag color={statusColor[latestRun.status]}>
                    {statusLabel[latestRun.status]}
                  </Tag>
                  <div className="agent-v2-inspector-plan">
                    <span>计划</span>
                    <strong>
                      {latestRun.plan.orchestration.coordinator} ·{' '}
                      {latestRun.plan.orchestration.execution} ·{' '}
                      {latestRun.plan.orchestration.scheduler}
                    </strong>
                  </div>
                  <div className="agent-v2-inspector-plan">
                    <span>自动组合策略</span>
                    <Space size={[4, 4]} wrap>
                      {(latestRun.plan.orchestration.strategyChain ?? []).map(
                        (strategy) => (
                          <Tag key={strategy} color="geekblue">
                            {strategy}
                          </Tag>
                        ),
                      )}
                    </Space>
                  </div>
                  <div className="agent-v2-inspector-plan">
                    <span>计划来源</span>
                    <strong>
                      {latestRun.plan.orchestration.planner ?? '—'}
                    </strong>
                  </div>
                  <div className="agent-v2-inspector-task-list">
                    {taskStates.map((state) => (
                      <div key={state.task.taskId}>
                        <span>{state.task.taskId}</span>
                        <Tag>{state.task.executor}</Tag>
                        {state.task.agentRole ? (
                          <Tag color="purple">{state.task.agentRole}</Tag>
                        ) : null}
                        <Tag
                          color={
                            state.task.status === 'completed'
                              ? 'success'
                              : state.task.status === 'failed'
                                ? 'error'
                                : state.task.status === 'running'
                                  ? 'processing'
                                  : 'default'
                          }
                        >
                          {state.task.status}
                        </Tag>
                      </div>
                    ))}
                  </div>
                  <div className="agent-v2-inspector-budget">
                    <span>模型调用</span>
                    <strong>
                      {latestRun.budget.used.modelCalls} /{' '}
                      {latestRun.budget.limits.maxModelCalls}
                    </strong>
                    <span>步骤</span>
                    <strong>
                      {latestRun.budget.used.steps} /{' '}
                      {latestRun.budget.limits.maxSteps}
                    </strong>
                  </div>
                </div>
              ) : (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description="发送消息后查看该轮 V2 Run"
                />
              )}
            </Card>

            <div className="agent-v2-chat-notice">
              <Typography.Text type="secondary">
                对话记录仅保存在当前浏览器标签页。每轮都有独立 Run
                ID，运行记录按 V2 的用户与租户权限读取。
              </Typography.Text>
            </div>
          </aside>
        </div>
      </div>
    </ModulePage>
  );
};

export default V2ChatPage;
