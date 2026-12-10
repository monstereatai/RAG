import '@ant-design/x-markdown/es/XMarkdown/index.css';
import {
  CheckCircleOutlined,
  ClockCircleOutlined,
  CopyOutlined,
  DownloadOutlined,
  ReloadOutlined,
  StopOutlined,
} from '@ant-design/icons';
import { XMarkdown } from '@ant-design/x-markdown';
import {
  Alert,
  Button,
  Card,
  Col,
  Collapse,
  Empty,
  Form,
  Input,
  List,
  message,
  Popconfirm,
  Row,
  Select,
  Space,
  Statistic,
  Switch,
  Table,
  Tag,
  Typography,
} from 'antd';
import React from 'react';
import { agentOpsNav, ModulePage } from '@/components/AdminShell';
import { getV2ContextRequirements } from './context-requirements';
import {
  cancelV2Run,
  getV2Capabilities,
  getV2Run,
  getV2RunEvents,
  resumeV2Run,
  startV2Run,
  type V2Capabilities,
  type V2RunEvent,
  type V2RunRecord,
  type V2RunStatus,
  type V2TaskState,
} from './service';
import './style.less';

const RUN_STORAGE_KEY = 'agent-runtime-v2-last-run';

const statusLabels: Record<V2RunStatus, string> = {
  queued: '排队中',
  running: '运行中',
  waiting_approval: '等待审批',
  blocked: '已阻塞',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
};

const statusColors: Record<V2RunStatus, string> = {
  queued: 'blue',
  running: 'processing',
  waiting_approval: 'orange',
  blocked: 'gold',
  completed: 'success',
  failed: 'error',
  cancelled: 'default',
};

const taskTypeOptions = [
  { value: 'rag_qa', label: 'RAG 问答' },
  { value: 'research', label: '研究' },
  { value: 'analysis', label: '分析' },
  { value: 'tool_task', label: '工具任务' },
  { value: 'workflow', label: '工作流' },
  { value: 'coding_task', label: '编码任务' },
  { value: 'multi_agent', label: '多 Agent 协作' },
];

const activeStatuses: V2RunStatus[] = ['queued', 'running', 'waiting_approval'];

function formatDate(value?: string) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN');
}

function compactJson(value: unknown) {
  if (value === undefined || value === null) return '—';
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function objectRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function artifactSummary(artifact: Record<string, unknown>) {
  const content = objectRecord(artifact.content);
  for (const key of ['summary', 'answer', 'markdown', 'text', 'output']) {
    const value = content?.[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return typeof artifact.content === 'string' ? artifact.content : '';
}

function runOutput(run: V2RunRecord) {
  const result = objectRecord(run.result);
  if (typeof result?.summary === 'string' && result.summary.trim()) {
    return result.summary;
  }
  const tasks = [...(run.plan?.tasks ?? [])].reverse();
  for (const task of tasks) {
    const artifactId = run.taskStates?.[task.taskId]?.artifactId;
    const artifact = artifactId ? run.artifacts?.[artifactId] : undefined;
    if (!artifact) continue;
    const summary = artifactSummary(artifact);
    if (summary) return summary;
  }
  return '';
}

function runReferences(run: V2RunRecord) {
  const references: unknown[] = [];
  const seen = new Set<string>();
  for (const artifact of Object.values(run.artifacts ?? {})) {
    const content = objectRecord(artifact.content);
    const artifactReferences = Array.isArray(content?.references)
      ? content.references
      : [];
    const sourceRefs = Array.isArray(artifact.sourceRefs)
      ? artifact.sourceRefs.filter(
          (item): item is string => typeof item === 'string',
        )
      : [];
    for (const reference of [...artifactReferences, ...sourceRefs]) {
      const record = objectRecord(reference);
      const key =
        typeof reference === 'string'
          ? reference
          : String(
              record?.id ??
                record?.docId ??
                record?.filename ??
                record?.title ??
                record?.name ??
                JSON.stringify(reference),
            );
      if (seen.has(key)) continue;
      seen.add(key);
      references.push(reference);
    }
  }
  return references.slice(0, 20);
}

function referenceLabel(reference: unknown, index: number) {
  if (typeof reference === 'string') return reference;
  const record = objectRecord(reference);
  const label =
    record?.title ??
    record?.filename ??
    record?.name ??
    record?.source ??
    record?.uri ??
    record?.id;
  return typeof label === 'string' ? label : `来源 ${index + 1}`;
}

function downloadRunOutput(
  run: V2RunRecord,
  output: string,
  references: unknown[],
) {
  const referenceLines = references.map(
    (reference, index) => `- ${referenceLabel(reference, index)}`,
  );
  const markdown = [
    `# V2 Run 输出`,
    '',
    `Run ID：${run.runId}`,
    '',
    output,
    ...(referenceLines.length ? ['', '## 引用来源', ...referenceLines] : []),
  ].join('\n');
  const url = URL.createObjectURL(
    new Blob([markdown], { type: 'text/markdown;charset=utf-8' }),
  );
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `v2-run-${run.runId.replace(/[^a-z0-9_-]/gi, '-').slice(0, 48)}.md`;
  anchor.click();
  URL.revokeObjectURL(url);
}

function statusTag(status: string) {
  const value = status as V2RunStatus;
  return (
    <Tag color={statusColors[value] ?? 'default'}>
      {statusLabels[value] ?? status}
    </Tag>
  );
}

const AgentRuntimeV2Page: React.FC = () => {
  const [form] = Form.useForm();
  const taskType = Form.useWatch('taskType', form);
  const objective = Form.useWatch('objective', form) ?? '';
  const contextRequirements = getV2ContextRequirements(taskType, objective);
  const [capabilities, setCapabilities] = React.useState<V2Capabilities | null>(
    null,
  );
  const [capabilityLoading, setCapabilityLoading] = React.useState(false);
  const [capabilityError, setCapabilityError] = React.useState('');
  const [starting, setStarting] = React.useState(false);
  const [runId, setRunId] = React.useState(() =>
    typeof window === 'undefined'
      ? ''
      : (window.sessionStorage.getItem(RUN_STORAGE_KEY) ?? ''),
  );
  const [runIdInput, setRunIdInput] = React.useState(runId);
  const [run, setRun] = React.useState<V2RunRecord | null>(null);
  const [events, setEvents] = React.useState<V2RunEvent[]>([]);
  const [runLoading, setRunLoading] = React.useState(false);
  const [runError, setRunError] = React.useState('');
  const [actionLoading, setActionLoading] = React.useState(false);

  const loadCapabilities = React.useCallback(async () => {
    setCapabilityLoading(true);
    setCapabilityError('');
    try {
      setCapabilities(await getV2Capabilities());
    } catch (error) {
      setCapabilityError(
        error instanceof Error ? error.message : 'V2 能力读取失败',
      );
    } finally {
      setCapabilityLoading(false);
    }
  }, []);

  const runStatus = run?.status;

  const loadRun = React.useCallback(
    async (targetRunId: string, quiet = false) => {
      if (!targetRunId.trim()) return;
      if (!quiet) setRunLoading(true);
      setRunError('');
      try {
        const nextRun = await getV2Run(targetRunId.trim());
        setRun(nextRun);
        try {
          const nextEvents = await getV2RunEvents(targetRunId.trim());
          setEvents(Array.isArray(nextEvents) ? nextEvents : []);
        } catch (error) {
          setEvents([]);
          setRunError(
            error instanceof Error ? error.message : '运行事件读取失败',
          );
        }
      } catch (error) {
        const detail =
          error instanceof Error ? error.message : 'V2 Run 读取失败';
        setRunError(detail);
        if (!quiet) message.error(detail);
      } finally {
        if (!quiet) setRunLoading(false);
      }
    },
    [],
  );

  React.useEffect(() => {
    void loadCapabilities();
  }, [loadCapabilities]);

  React.useEffect(() => {
    if (runId) void loadRun(runId, true);
  }, [runId, loadRun]);

  React.useEffect(() => {
    const shouldPoll = runStatus ? activeStatuses.includes(runStatus) : false;
    if (!runId || !shouldPoll) return undefined;
    const timer = window.setInterval(() => void loadRun(runId, true), 4000);
    return () => window.clearInterval(timer);
  }, [runId, runStatus, loadRun]);

  const handleStart = async (values: {
    objective: string;
    taskType?: string;
    projectId?: string;
    artifactId?: string;
    planningMode: 'auto' | 'rules' | 'llm';
    allowDynamicReplanning: boolean;
    approvalMode: 'policy' | 'always';
  }) => {
    setStarting(true);
    try {
      const started = await startV2Run({
        objective: values.objective.trim(),
        taskType: values.taskType || undefined,
        context: {
          ...(values.projectId?.trim()
            ? { projectId: values.projectId.trim() }
            : {}),
          ...(values.artifactId?.trim()
            ? { artifactId: values.artifactId.trim() }
            : {}),
        },
        options: {
          planningMode: values.planningMode,
          allowDynamicReplanning: values.allowDynamicReplanning,
          approvalMode: values.approvalMode,
        },
      });
      setRun(null);
      setEvents([]);
      setRunId(started.runId);
      setRunIdInput(started.runId);
      window.sessionStorage.setItem(RUN_STORAGE_KEY, started.runId);
      message.success('V2 Run 已创建，正在读取运行状态');
      await loadRun(started.runId, true);
    } catch (error) {
      message.error(error instanceof Error ? error.message : 'V2 Run 启动失败');
    } finally {
      setStarting(false);
    }
  };

  const handleOpenRun = () => {
    const nextRunId = runIdInput.trim();
    if (!nextRunId) {
      message.warning('请输入 V2 Run ID');
      return;
    }
    setRun(null);
    setEvents([]);
    setRunId(nextRunId);
    window.sessionStorage.setItem(RUN_STORAGE_KEY, nextRunId);
    void loadRun(nextRunId);
  };

  const handleResume = async (approval?: 'approved' | 'rejected') => {
    if (!runId) return;
    setActionLoading(true);
    try {
      await resumeV2Run(
        runId,
        approval
          ? {
              approval,
              feedback: approval === 'rejected' ? '后台审批拒绝' : undefined,
            }
          : {},
      );
      message.success(
        approval === 'rejected' ? '已驳回并恢复运行' : '已提交恢复指令',
      );
      await loadRun(runId, true);
    } catch (error) {
      message.error(error instanceof Error ? error.message : 'V2 Run 恢复失败');
    } finally {
      setActionLoading(false);
    }
  };

  const handleCancel = async () => {
    if (!runId) return;
    setActionLoading(true);
    try {
      await cancelV2Run(runId, '由管理后台取消');
      message.success('已提交取消指令');
      await loadRun(runId, true);
    } catch (error) {
      message.error(error instanceof Error ? error.message : 'V2 Run 取消失败');
    } finally {
      setActionLoading(false);
    }
  };

  const taskRows = run ? Object.values(run.taskStates ?? {}) : [];
  const artifactRows = run ? Object.values(run.artifacts ?? {}) : [];
  const output = run ? runOutput(run) : '';
  const references = run ? runReferences(run) : [];
  const canCancel = run
    ? !['completed', 'failed', 'cancelled'].includes(run.status)
    : false;

  return (
    <ModulePage activeKey="v2" navItems={agentOpsNav} title="Agent 运营">
      <div className="agent-v2-page">
        <header className="agent-v2-header">
          <div>
            <div className="agent-v2-eyebrow">AGENT RUNTIME / V2</div>
            <h1>Agent 动态编排 V2</h1>
            <p>
              显式创建并观察 V2
              Run，查看计划、任务、预算与事件。这里是独立入口，不会改变现有 Chat
              / RAG 检索路由。
            </p>
          </div>
          <Tag color="blue">独立链路</Tag>
        </header>

        {capabilityError ? (
          <Alert
            showIcon
            type="error"
            message="V2 能力读取失败"
            description={capabilityError}
            action={
              <Button size="small" onClick={() => void loadCapabilities()}>
                重试
              </Button>
            }
          />
        ) : null}

        <Card
          className="agent-v2-capability-card"
          loading={capabilityLoading && !capabilities}
          title="V2 能力与运行边界"
          extra={
            <Button
              icon={<ReloadOutlined />}
              loading={capabilityLoading}
              onClick={() => void loadCapabilities()}
            >
              刷新能力
            </Button>
          }
        >
          {capabilities ? (
            <>
              <Alert
                showIcon
                className="agent-v2-boundary-alert"
                type={capabilities.enabled ? 'success' : 'warning'}
                message={
                  capabilities.enabled
                    ? 'V2 已启用，可通过此页面显式创建 Run'
                    : 'V2 当前未启用'
                }
                description={`${capabilities.note ?? ''} 默认入口：${capabilities.defaultEntry ?? 'v1'}。`}
              />
              <Row gutter={[16, 16]}>
                <Col xs={12} md={6}>
                  <Statistic
                    title="入口版本"
                    value={capabilities.entryVersion ?? 'v2'}
                  />
                </Col>
                <Col xs={12} md={6}>
                  <Statistic
                    title="可用 Executor"
                    value={capabilities.executors?.length ?? 0}
                  />
                </Col>
                <Col xs={12} md={6}>
                  <Statistic
                    title="最大步骤数"
                    value={capabilities.budgets?.maxSteps ?? '—'}
                  />
                </Col>
                <Col xs={12} md={6}>
                  <Statistic
                    title="最大模型调用"
                    value={capabilities.budgets?.maxModelCalls ?? '—'}
                  />
                </Col>
              </Row>
              <div className="agent-v2-capability-lines">
                <div>
                  <span>Executor</span>
                  <Space wrap>
                    {(capabilities.executors ?? []).map((executor) => (
                      <Tag key={executor.id} color="geekblue">
                        {executor.id}
                      </Tag>
                    ))}
                    {!capabilities.executors?.length ? (
                      <Typography.Text type="secondary">
                        暂无可用 Executor
                      </Typography.Text>
                    ) : null}
                  </Space>
                </div>
                <div>
                  <span>能力控制</span>
                  <Space wrap>
                    {(capabilities.controls ?? []).map((control) => (
                      <Tag key={control}>{control}</Tag>
                    ))}
                  </Space>
                </div>
              </div>
            </>
          ) : capabilityError ? null : (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="等待 V2 能力信息"
            />
          )}
        </Card>

        <Row
          gutter={[16, 16]}
          align="stretch"
          className="agent-v2-workspace-row"
        >
          <Col xs={24} xl={11}>
            <Card
              title="创建 V2 Run"
              className="agent-v2-card agent-v2-create-card"
            >
              <Form
                form={form}
                layout="vertical"
                initialValues={{
                  planningMode: 'auto',
                  allowDynamicReplanning: true,
                  approvalMode: 'policy',
                }}
                onFinish={handleStart}
              >
                <Form.Item
                  label="任务目标"
                  name="objective"
                  rules={[
                    {
                      required: true,
                      whitespace: true,
                      message: '请输入任务目标',
                    },
                    { max: 10000, message: '目标不能超过 10000 个字符' },
                  ]}
                >
                  <Input.TextArea
                    autoSize={{ minRows: 4, maxRows: 9 }}
                    maxLength={10000}
                    showCount
                    placeholder="描述希望 Agent 完成的目标。V2 会根据目标生成经过校验的执行计划。"
                  />
                </Form.Item>
                <Row gutter={12}>
                  <Col xs={24} md={12}>
                    <Form.Item label="任务类型（可选）" name="taskType">
                      <Select
                        allowClear
                        options={taskTypeOptions}
                        placeholder="交由路由器判断"
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={12}>
                    <Form.Item label="计划模式" name="planningMode">
                      <Select
                        options={[
                          { value: 'auto', label: '自动选择' },
                          { value: 'rules', label: '规则路由' },
                          { value: 'llm', label: '模型规划' },
                        ]}
                      />
                    </Form.Item>
                  </Col>
                </Row>
                <Row gutter={12}>
                  <Col xs={24} md={12}>
                    <Form.Item
                      label={
                        contextRequirements.projectId
                          ? '项目 ID（必填）'
                          : '项目 ID（Workflow 需要）'
                      }
                      name="projectId"
                      dependencies={['taskType', 'objective']}
                      rules={
                        contextRequirements.projectId
                          ? [
                              {
                                required: true,
                                whitespace: true,
                                message: '执行 Workflow 前请提供项目 ID',
                              },
                            ]
                          : []
                      }
                    >
                      <Input placeholder="Workflow 或复合评审任务需要项目 ID" />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={12}>
                    <Form.Item
                      label={
                        contextRequirements.artifactId
                          ? '产物 ID（必填）'
                          : '产物 ID（Coding Task 需要）'
                      }
                      name="artifactId"
                      dependencies={['taskType']}
                      rules={
                        contextRequirements.artifactId
                          ? [
                              {
                                required: true,
                                whitespace: true,
                                message: '执行 Coding Task 前请提供产物 ID',
                              },
                            ]
                          : []
                      }
                    >
                      <Input placeholder="Coding Task 需要可执行的产物 ID" />
                    </Form.Item>
                  </Col>
                </Row>
                <Row gutter={12} align="middle">
                  <Col xs={24} md={12}>
                    <Form.Item label="审批策略" name="approvalMode">
                      <Select
                        options={[
                          { value: 'policy', label: '按计划策略审批' },
                          { value: 'always', label: '每个任务都需审批' },
                        ]}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={12}>
                    <Form.Item
                      label="允许动态重规划"
                      name="allowDynamicReplanning"
                      valuePropName="checked"
                    >
                      <Switch checkedChildren="开启" unCheckedChildren="关闭" />
                    </Form.Item>
                  </Col>
                </Row>
                <Button
                  block
                  disabled={!capabilities?.enabled}
                  htmlType="submit"
                  loading={starting}
                  type="primary"
                >
                  创建并运行 V2 Run
                </Button>
                {!capabilities?.enabled && !capabilityLoading ? (
                  <Typography.Paragraph
                    className="agent-v2-form-help"
                    type="secondary"
                  >
                    启动入口在能力启用后开放；现有 V1 和检索入口保持独立。
                  </Typography.Paragraph>
                ) : null}
              </Form>
            </Card>
          </Col>

          <Col xs={24} xl={13}>
            <Card
              className="agent-v2-card agent-v2-run-card"
              title="Run 状态"
              extra={
                <Button
                  icon={<ReloadOutlined />}
                  loading={runLoading}
                  disabled={!runId}
                  onClick={() => void loadRun(runId)}
                >
                  刷新
                </Button>
              }
            >
              <Space.Compact className="agent-v2-run-search">
                <Input
                  aria-label="V2 Run ID"
                  placeholder="输入 V2 Run ID"
                  value={runIdInput}
                  onChange={(event) => setRunIdInput(event.target.value)}
                  onPressEnter={handleOpenRun}
                />
                <Button
                  type="primary"
                  loading={runLoading}
                  onClick={handleOpenRun}
                >
                  打开
                </Button>
              </Space.Compact>

              {runError ? (
                <Alert
                  showIcon
                  className="agent-v2-run-error"
                  type="error"
                  message="无法读取此 Run"
                  description={runError}
                />
              ) : null}

              {run ? (
                <div className="agent-v2-run-summary">
                  <div className="agent-v2-run-title">
                    <div>
                      <Typography.Text type="secondary">
                        当前 Run
                      </Typography.Text>
                      <Typography.Paragraph
                        copyable={{ text: run.runId }}
                        className="agent-v2-run-id"
                      >
                        {run.runId}
                      </Typography.Paragraph>
                    </div>
                    {statusTag(run.status)}
                  </div>
                  <div className="agent-v2-meta-grid">
                    <div>
                      <span>任务类型</span>
                      <strong>{run.plan?.taskType ?? '—'}</strong>
                    </div>
                    <div>
                      <span>计划版本</span>
                      <strong>v{run.plan?.planVersion ?? '—'}</strong>
                    </div>
                    <div>
                      <span>执行模式</span>
                      <strong>
                        {run.plan?.orchestration?.execution ?? '—'}
                      </strong>
                    </div>
                    <div>
                      <span>调度模式</span>
                      <strong>
                        {run.plan?.orchestration?.scheduler ?? '—'}
                      </strong>
                    </div>
                    <div>
                      <span>自动组合策略</span>
                      <Space size={[4, 4]} wrap>
                        {(run.plan?.orchestration?.strategyChain ?? []).map(
                          (strategy) => (
                            <Tag key={strategy} color="geekblue">
                              {strategy}
                            </Tag>
                          ),
                        )}
                        {!run.plan?.orchestration?.strategyChain?.length ? (
                          <Typography.Text type="secondary">—</Typography.Text>
                        ) : null}
                      </Space>
                    </div>
                    <div>
                      <span>计划来源</span>
                      <strong>{run.plan?.orchestration?.planner ?? '—'}</strong>
                    </div>
                    <div>
                      <span>创建时间</span>
                      <strong>{formatDate(run.createdAt)}</strong>
                    </div>
                    <div>
                      <span>更新时间</span>
                      <strong>{formatDate(run.updatedAt)}</strong>
                    </div>
                  </div>
                  {run.error || run.failureAttribution ? (
                    <Alert
                      showIcon
                      className="agent-v2-run-error"
                      type="error"
                      message={run.failureAttribution || '运行失败'}
                      description={run.error}
                    />
                  ) : null}
                  {run.status === 'waiting_approval' ? (
                    <Alert
                      showIcon
                      className="agent-v2-approval-alert"
                      type="warning"
                      message="Run 正在等待人工审批"
                      description="请在确认计划和任务后选择批准或驳回。"
                    />
                  ) : null}
                  <Space wrap>
                    {run.status === 'waiting_approval' ? (
                      <>
                        <Button
                          icon={<CheckCircleOutlined />}
                          loading={actionLoading}
                          type="primary"
                          onClick={() => void handleResume('approved')}
                        >
                          批准并继续
                        </Button>
                        <Button
                          danger
                          loading={actionLoading}
                          onClick={() => void handleResume('rejected')}
                        >
                          驳回并继续
                        </Button>
                      </>
                    ) : null}
                    {run.status === 'queued' || run.status === 'running' ? (
                      <Button
                        icon={<ClockCircleOutlined />}
                        loading={actionLoading}
                        onClick={() => void handleResume()}
                      >
                        重新调度
                      </Button>
                    ) : null}
                    {canCancel ? (
                      <Popconfirm
                        title="取消这个 V2 Run？"
                        description="运行中的任务会收到取消信号。"
                        okText="确认取消"
                        cancelText="返回"
                        onConfirm={() => void handleCancel()}
                      >
                        <Button
                          danger
                          icon={<StopOutlined />}
                          loading={actionLoading}
                        >
                          取消 Run
                        </Button>
                      </Popconfirm>
                    ) : null}
                  </Space>
                </div>
              ) : (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={
                    runLoading
                      ? 'Run 状态读取中'
                      : '创建 Run，或输入 Run ID 查看详情'
                  }
                />
              )}
            </Card>
          </Col>
        </Row>

        {run ? (
          <>
            <Card
              className="agent-v2-card agent-v2-result-card"
              title={
                <Space>
                  <span>运行结果与产物</span>
                  {statusTag(run.status)}
                </Space>
              }
              extra={
                output ? (
                  <Space>
                    <Button
                      icon={<CopyOutlined />}
                      onClick={() => {
                        if (!navigator.clipboard?.writeText) {
                          message.error('当前浏览器不支持复制，请手动选择文本');
                          return;
                        }
                        void navigator.clipboard
                          .writeText(output)
                          .then(() => message.success('结果已复制'))
                          .catch(() =>
                            message.error('复制失败，请手动选择文本'),
                          );
                      }}
                    >
                      复制结果
                    </Button>
                    <Button
                      icon={<DownloadOutlined />}
                      onClick={() => downloadRunOutput(run, output, references)}
                    >
                      下载 Markdown
                    </Button>
                  </Space>
                ) : null
              }
            >
              {output ? (
                <div className="agent-v2-result-content">
                  <XMarkdown
                    className="agent-v2-result-markdown"
                    content={output}
                    escapeRawHtml
                    openLinksInNewTab
                    paragraphTag="div"
                  />
                  {references.length ? (
                    <div className="agent-v2-result-references">
                      <Typography.Title level={5}>
                        引用来源（{references.length}）
                      </Typography.Title>
                      <List
                        size="small"
                        dataSource={references}
                        renderItem={(reference, index) => {
                          const record = objectRecord(reference);
                          const url = record?.url ?? record?.href;
                          const label = referenceLabel(reference, index);
                          return (
                            <List.Item>
                              {typeof url === 'string' &&
                              /^https?:\/\//i.test(url) ? (
                                <Typography.Link
                                  href={url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  {label}
                                </Typography.Link>
                              ) : (
                                <Typography.Text>{label}</Typography.Text>
                              )}
                            </List.Item>
                          );
                        }}
                      />
                    </div>
                  ) : null}
                </div>
              ) : artifactRows.length ? (
                <Alert
                  showIcon
                  type="info"
                  message="本次 Run 已生成产物，展开下方产物明细查看内容。"
                />
              ) : activeStatuses.includes(run.status) ? (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description="任务执行中，生成的结果会显示在这里"
                />
              ) : (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description="本次 Run 暂无可展示的文本产物"
                />
              )}
              {artifactRows.length ? (
                <div className="agent-v2-result-artifacts">
                  <Typography.Title level={5}>
                    产物明细（{artifactRows.length}）
                  </Typography.Title>
                  <Collapse
                    items={artifactRows.map((artifact, index) => {
                      const content = objectRecord(artifact.content);
                      const summary = artifactSummary(artifact);
                      return {
                        key: String(artifact.artifactId ?? index),
                        label: (
                          <Space wrap>
                            <Typography.Text strong>
                              {String(artifact.artifactType ?? '运行产物')}
                            </Typography.Text>
                            <Tag>{String(artifact.producer ?? 'unknown')}</Tag>
                            <Typography.Text type="secondary">
                              {String(artifact.taskId ?? '')}
                            </Typography.Text>
                          </Space>
                        ),
                        children: (
                          <div className="agent-v2-artifact-content">
                            {summary ? (
                              <XMarkdown
                                className="agent-v2-result-markdown"
                                content={summary}
                                escapeRawHtml
                                openLinksInNewTab
                                paragraphTag="div"
                              />
                            ) : null}
                            <details>
                              <summary>查看完整产物数据</summary>
                              <pre>
                                {compactJson(content ?? artifact.content)}
                              </pre>
                            </details>
                            <Typography.Text
                              className="agent-v2-artifact-id"
                              type="secondary"
                            >
                              Artifact ID：{String(artifact.artifactId ?? '—')}
                            </Typography.Text>
                          </div>
                        ),
                      };
                    })}
                  />
                </div>
              ) : null}
            </Card>

            <Card title="执行计划与任务" className="agent-v2-card">
              <div className="agent-v2-objective">
                <span>目标</span>
                <Typography.Paragraph>
                  {run.plan?.objective ?? '—'}
                </Typography.Paragraph>
              </div>
              <div className="agent-v2-budget-grid">
                <Statistic
                  title="步骤"
                  value={run.budget?.used?.steps ?? 0}
                  suffix={`/ ${run.budget?.limits?.maxSteps ?? '—'}`}
                />
                <Statistic
                  title="模型调用"
                  value={run.budget?.used?.modelCalls ?? 0}
                  suffix={`/ ${run.budget?.limits?.maxModelCalls ?? '—'}`}
                />
                <Statistic
                  title="工具调用"
                  value={run.budget?.used?.toolCalls ?? 0}
                  suffix={`/ ${run.budget?.limits?.maxToolCalls ?? '—'}`}
                />
                <Statistic
                  title="Token"
                  value={run.budget?.used?.tokens ?? 0}
                  suffix={`/ ${run.budget?.limits?.maxTokens ?? '—'}`}
                />
                <Statistic
                  title="预估费用（USD）"
                  value={run.budget?.used?.estimatedCostUsd ?? 0}
                  precision={4}
                />
              </div>
              <Table<V2TaskState>
                className="agent-v2-task-table"
                dataSource={taskRows}
                rowKey={(row) => row.task.taskId}
                pagination={false}
                scroll={{ x: 760 }}
                columns={[
                  {
                    title: '任务',
                    dataIndex: ['task', 'taskId'],
                    width: 150,
                    render: (taskId: string, row) => (
                      <Space direction="vertical" size={0}>
                        <Typography.Text strong>{taskId}</Typography.Text>
                        <Typography.Text type="secondary">
                          {row.task.taskType}
                        </Typography.Text>
                      </Space>
                    ),
                  },
                  {
                    title: 'Executor',
                    dataIndex: ['task', 'executor'],
                    width: 130,
                    render: (value: string) => <Tag>{value}</Tag>,
                  },
                  {
                    title: 'Worker 策略 / 角色',
                    dataIndex: ['task', 'workerMode'],
                    width: 190,
                    render: (value: string, row) => (
                      <Space size={[4, 4]} wrap>
                        <Tag>{value}</Tag>
                        {row.task.agentRole ? (
                          <Tag color="purple">{row.task.agentRole}</Tag>
                        ) : null}
                      </Space>
                    ),
                  },
                  {
                    title: '状态',
                    dataIndex: ['task', 'status'],
                    width: 120,
                    render: (value: string) => statusTag(value),
                  },
                  { title: '重试', dataIndex: 'attempts', width: 80 },
                  {
                    title: '任务目标',
                    dataIndex: ['task', 'objective'],
                    ellipsis: true,
                  },
                  {
                    title: '结果 / 错误',
                    dataIndex: 'error',
                    width: 220,
                    render: (value: string | undefined, row) =>
                      value || row.artifactId || '—',
                  },
                ]}
              />
            </Card>

            <Card
              title={`运行事件（${events.length}）`}
              className="agent-v2-card agent-v2-events-card"
            >
              {events.length ? (
                <List
                  dataSource={[...events].reverse()}
                  rowKey={(event) =>
                    event.id || `${event.sequence}:${event.eventType}`
                  }
                  renderItem={(event) => (
                    <List.Item className="agent-v2-event-row">
                      <div className="agent-v2-event-main">
                        <div>
                          <Typography.Text strong>
                            #{event.sequence} · {event.eventType}
                          </Typography.Text>
                          <Typography.Text type="secondary">
                            {formatDate(event.createdAt)} · {event.actor}
                          </Typography.Text>
                        </div>
                        <pre>{compactJson(event.payload)}</pre>
                      </div>
                    </List.Item>
                  )}
                />
              ) : (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description="暂无运行事件"
                />
              )}
            </Card>
          </>
        ) : null}
      </div>
    </ModulePage>
  );
};

export default AgentRuntimeV2Page;
