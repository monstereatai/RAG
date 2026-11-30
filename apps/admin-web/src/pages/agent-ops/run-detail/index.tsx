import { ArrowLeftOutlined, ReloadOutlined } from "@ant-design/icons";
import { AssistantMarkdown } from "@/components/AssistantMarkdown";
import { ModulePage, agentOpsNav } from "@/components/AdminShell";
import { WorkbenchState } from "@/pages/qa-ops/workbench/workbench-state";
import { history, useParams } from "@umijs/max";
import { Alert, Button, Card, Collapse, Descriptions, Table, Tag, message } from "antd";
import React from "react";
import {
  getAgentRunDetail,
  getAgentRunDetailArtifacts,
  retryAgentRunRecord,
  type AgentRunArtifactSummary,
  type AgentRunAction,
  type AgentRunDetail,
  type AgentRunEvent,
  unwrapData,
} from "../service";

const EVENT_LABELS: Record<string, string> = {
  "run.started": "运行开始",
  "request.snapshot": "请求快照",
  "agent.plan.created": "Runtime 计划",
  "skill.selected": "Skill 选择",
  "context.policy.selected": "上下文策略",
  "memory.context.loaded": "上下文加载",
  "route.selected": "路由选择",
  "retrieval.completed": "检索完成",
  "tool.call": "工具调用",
  "tool.called": "工具调用",
  "tool.result": "工具结果",
  "tool.failed": "工具失败",
  "tool.blocked": "工具拦截",
  "tool.unknown": "工具结果未知",
  "approval.asked": "请求审批",
  "approval.decided": "审批决定",
  "approval.auto_granted": "受限自动批准",
  "approval.required": "需要审批",
  "node.started": "节点开始",
  "node.completed": "节点完成",
  "node.failed": "节点失败",
  "run.retry": "运行重试",
  "run.completed": "运行完成",
  "run.failed": "运行失败",
  "goal.completed": "目标完成",
  "goal.blocked": "目标阻塞",
  "artifact.published": "产物发布",
  "agent.loop.started": "Agent Loop 开始",
  "agent.loop.round.started": "Loop 轮次开始",
  "agent.loop.model.started": "模型决策开始",
  "agent.loop.model.completed": "模型决策完成",
  "agent.loop.checkpoint.saved": "Loop 快照保存",
  "agent.loop.checkpoint.skipped": "Loop 快照跳过",
  "agent.loop.round.completed": "Loop 轮次完成",
  "agent.loop.completed": "Agent Loop 完成",
  "agent.loop.blocked": "Agent Loop 阻断",
  "agent.loop.failed": "Agent Loop 失败",
  "agent.loop.budget_exceeded": "Loop 预算超限",
};

const tagColor = (eventType: string) => {
  if (/failed|blocked|denied|exceeded/.test(eventType)) return "error";
  if (/completed|result|decided|published/.test(eventType)) return "success";
  if (/approval|required|retry/.test(eventType)) return "warning";
  return "processing";
};

const formatJson = (value: unknown) => JSON.stringify(value ?? {}, null, 2);

export default function AgentRunDetailPage() {
  const { id = "" } = useParams<{ id: string }>();
  const [run, setRun] = React.useState<AgentRunDetail | null>(null);
  const [artifactSummary, setArtifactSummary] = React.useState<AgentRunArtifactSummary | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [retrying, setRetrying] = React.useState(false);

  const load = React.useCallback(async (signal?: AbortSignal, silent = false) => {
    if (!id) return;
    if (!silent) setLoading(true);
    try {
      const result = await getAgentRunDetail(decodeURIComponent(id), signal);
      const detail = unwrapData<AgentRunDetail>(result);
      if (!detail?.id) throw new Error("运行记录不存在");
      setRun(detail);
      try {
        const artifactResult = await getAgentRunDetailArtifacts(decodeURIComponent(id), signal);
        setArtifactSummary(unwrapData<AgentRunArtifactSummary>(artifactResult) ?? { files: [], structuredArtifacts: [] });
      } catch (artifactError) {
        if (signal?.aborted) return;
        setArtifactSummary({ files: [], structuredArtifacts: [] });
        message.warning(artifactError instanceof Error ? `关联 Artifact 加载失败：${artifactError.message}` : "关联 Artifact 加载失败");
      }
    } catch (error) {
      if (signal?.aborted) return;
      setRun(null);
      setArtifactSummary(null);
      message.error(error instanceof Error ? error.message : "运行详情加载失败");
    } finally {
      if (!signal?.aborted && !silent) setLoading(false);
    }
  }, [id]);

  React.useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  React.useEffect(() => {
    if (run?.status !== "running") return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => void load(controller.signal, true), 2_000);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [load, run?.status]);

  const retry = async () => {
    if (!run) return;
    setRetrying(true);
    try {
      const result = unwrapData<{ runId?: string; status?: string }>(
        await retryAgentRunRecord(run.id),
      );
      if (!result?.runId) throw new Error("服务没有返回新的运行记录");
      message.success(
        result.status === "waiting_approval"
          ? "Agentic 重跑已暂停，等待审批"
          : "Agentic 链路重跑完成",
      );
      history.push(`/agent-ops/run-center/${encodeURIComponent(result.runId)}`);
    } catch (error) {
      message.error(error instanceof Error ? error.message : "Agentic 重跑失败");
    } finally {
      setRetrying(false);
    }
  };

  const generatedArtifacts = artifactSummary?.files ?? [];
  const structuredArtifacts = artifactSummary?.structuredArtifacts ?? [];
  const artifactCount = generatedArtifacts.length + structuredArtifacts.length;
  const runtimePlanEvent = (run?.events ?? []).find((event: AgentRunEvent) => event.eventType === "agent.plan.created");
  const runtimePlan = runtimePlanEvent?.payload as {
    planId?: string;
    mode?: string;
    selectedSkills?: string[];
    selectedSkillVersions?: Record<string, string>;
    skillMatching?: 'matched' | 'skipped_simple';
    contextPolicy?: { maxHistoryTurns?: number; maxContextCharacters?: number; compressionThreshold?: number; isolatedByThread?: boolean };
    stages?: Array<Record<string, unknown>>;
  } | undefined;
  const failureOnset = run?.failureOnset;
  const canRetry = Boolean(
    run &&
      (run.status === "failed" || run.status === "cancelled") &&
      ["auto", "agentic"].includes(run.mode) &&
      run.route !== "simple" &&
      run.route !== "production_workflow",
  );
  const loopEvents = (run?.events ?? []).filter((event: AgentRunEvent) => String(event.eventType).startsWith("agent.loop."));
  const loopFinalEvent = [...loopEvents].reverse().find((event: AgentRunEvent) => /agent\.loop\.(completed|blocked|failed|budget_exceeded)/.test(event.eventType));
  const scrollToArtifacts = () => {
    document.getElementById("run-artifacts")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const content = loading ? (
    <WorkbenchState kind="loading" title="正在加载运行详情" />
  ) : !run ? (
    <WorkbenchState
      kind="empty"
      title="运行记录不存在"
      detail="可能已删除或无权访问该 Run。"
      onRetry={() => history.push("/agent-ops/run-center")}
      retryLabel="返回运行中心"
    />
  ) : (
    <>
      <Card
        title="运行总览"
        extra={<span><Button icon={<ArrowLeftOutlined />} onClick={() => history.push("/agent-ops/run-center")}>返回运行中心</Button><Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()} style={{ marginLeft: 8 }}>刷新</Button><Button danger disabled={!canRetry} loading={retrying} onClick={() => void retry()} style={{ marginLeft: 8 }}>重跑 Agentic 链路</Button></span>}
      >
        <Descriptions bordered column={3} items={[
          { key: "id", label: "运行 ID", children: run.id },
          { key: "thread", label: "会话 Thread", children: run.threadId },
          { key: "status", label: "状态", children: <Tag color={run.status === "completed" ? "success" : run.status === "failed" ? "error" : "processing"}>{run.status}</Tag> },
          { key: "mode", label: "模式／路由", children: `${run.mode}／${run.route || "未路由"}` },
          { key: "budget", label: "步骤／工具预算", children: `${run.actionCount}/${run.maxSteps}；${run.toolCallCount}/${run.maxToolCalls}` },
          { key: "cost", label: "重试／估算成本", children: `${run.retryCount} 次／$${Number(run.costUsd ?? 0).toFixed(4)}` },
          { key: "artifacts", label: "关联 Artifact", children: `${artifactCount} 个` },
          { key: "goal", label: "目标状态", span: 3, children: run.goal ? `${run.goal.status}：${run.goal.objective}${run.goal.reason ? `；${run.goal.reason}` : ""}` : "未记录" },
          { key: "summary", label: "结果预览", span: 3, children: run.resultSummary ? <div className="answer-card run-result-preview"><AssistantMarkdown content={run.resultSummary} status="done" /></div> : run.errorMessage || "运行中，尚未生成最终结果" },
          { key: "failure", label: "失败起点", span: 3, children: failureOnset?.found ? `${failureOnset.eventType}／序号 ${failureOnset.sequence ?? "-"}：${failureOnset.reason}；建议：${failureOnset.recommendation}` : "未发现明确失败起点" },
        ]} />
      </Card>

      <Card title="Agent Loop 执行摘要" style={{ marginTop: 16 }}>
        {loopEvents.length === 0 ? (
          <Alert showIcon type="info" title="本次运行未进入 Agent Loop" description="Simple 快速问答不使用循环；历史运行或在 Loop 接入前完成的记录也不会产生循环事件。" />
        ) : (
          <Descriptions bordered column={4} size="small" items={[
            { key: "starts", label: "循环实例", children: run.metrics?.loopStarts ?? 0 },
            { key: "rounds", label: "完成轮次", children: run.metrics?.loopRounds ?? 0 },
            { key: "checkpoints", label: "Redis 快照", children: loopEvents.filter((event: AgentRunEvent) => event.eventType === "agent.loop.checkpoint.saved").length },
            { key: "status", label: "终止状态", children: loopFinalEvent ? <Tag color={tagColor(loopFinalEvent.eventType)}>{EVENT_LABELS[loopFinalEvent.eventType] ?? loopFinalEvent.eventType}</Tag> : "运行中" },
            { key: "reason", label: "终止原因", span: 4, children: String(loopFinalEvent?.payload?.terminationReason ?? "尚未产生终止事件") },
          ]} />
        )}
      </Card>

      <Card title="Agent Runtime 计划" style={{ marginTop: 16 }}>
        {!runtimePlan ? <Alert showIcon type="info" title="本次运行没有 Runtime 计划事件" description="历史运行可能早于 Runtime 控制层接入；新建问答或工作流后可查看计划、Skill 和上下文策略。" /> : (
          <>
            <Descriptions bordered column={3} size="small" items={[
              { key: "plan", label: "计划 ID", children: runtimePlan.planId },
              { key: "mode", label: "模式", children: runtimePlan.mode },
              { key: "skills", label: "已选 Skill／版本", children: runtimePlan.skillMatching === "skipped_simple" ? "Simple 模式跳过匹配" : runtimePlan.selectedSkills?.map((name) => `${name}@${runtimePlan.selectedSkillVersions?.[name]?.slice(0, 12) ?? "版本未记录"}`).join("、") || "未匹配" },
              { key: "context", label: "上下文策略", span: 3, children: `历史 ${runtimePlan.contextPolicy?.maxHistoryTurns ?? "-"} 轮；预算 ${runtimePlan.contextPolicy?.maxContextCharacters ?? "-"} 字符；压缩阈值 ${runtimePlan.contextPolicy?.compressionThreshold ?? "-"} 字符；Thread 隔离：${runtimePlan.contextPolicy?.isolatedByThread ? "是" : "否"}` },
            ]} />
            <Table rowKey="id" size="small" pagination={false} style={{ marginTop: 12 }} dataSource={runtimePlan.stages ?? []} columns={[
              { title: "阶段", dataIndex: "id" },
              { title: "角色", dataIndex: "role" },
              { title: "执行方式", dataIndex: "execution" },
              { title: "依赖", dataIndex: "dependsOn", render: (value) => value?.join("、") || "无" },
              { title: "说明", dataIndex: "description" },
            ]} />
          </>
        )}
      </Card>

      <Card title={`可审计事件时间线（${run.events?.length ?? 0}）`} style={{ marginTop: 16 }}>
        <Alert showIcon type="info" style={{ marginBottom: 16 }} title="从请求快照到最终结果的完整回放" description="展开事件可查看当时的结构化载荷。请求快照只保留 Prompt 版本、检索配置、记忆数量与工具策略，不保存原始敏感问题全文。" />
        <Table
          rowKey="id"
          size="small"
          pagination={{ pageSize: 12 }}
          dataSource={run.events ?? []}
          expandable={{ expandedRowRender: (record: AgentRunEvent) => <pre style={{ whiteSpace: "pre-wrap", margin: 0 }}>{formatJson(record.payload)}</pre> }}
          columns={[
            { title: "序号", dataIndex: "sequence", width: 70 },
            { title: "事件", dataIndex: "eventType", render: (value) => <Tag color={tagColor(String(value))}>{EVENT_LABELS[String(value)] ?? value}</Tag> },
            { title: "执行者", dataIndex: "actor", width: 130 },
            { title: "目标", dataIndex: "target", render: (value) => value || "-" },
            { title: "时间", dataIndex: "createdAt", width: 180, render: (value) => value ? new Date(value).toLocaleString("zh-CN") : "-" },
          ]}
        />
      </Card>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(420px, 1fr))", gap: 16, marginTop: 16 }}>
        <Card title={`工具／动作审计（${run.actions?.length ?? 0}）`} size="small">
          <Table rowKey="id" size="small" pagination={{ pageSize: 6 }} dataSource={run.actions ?? []} expandable={{ expandedRowRender: (record: AgentRunAction) => <Collapse items={[{ key: "input", label: "输入", children: <pre>{record.input || "-"}</pre> }, { key: "output", label: "输出", children: <pre>{record.output || "-"}</pre> }]} /> }} columns={[
            { title: "动作", dataIndex: "name" },
            { title: "状态", dataIndex: "status", render: (value) => <Tag color={value === "success" ? "success" : value === "failed" ? "error" : "warning"}>{value}</Tag> },
            { title: "风险", dataIndex: "riskLevel" },
            { title: "耗时", dataIndex: "durationMs", render: (value) => `${value ?? 0} ms` },
          ]} />
        </Card>
        <Card title="运行指标与关联入口" size="small">
          <Descriptions column={2} size="small" items={[
            { key: "events", label: "事件", children: run.metrics?.total ?? 0 },
            { key: "snapshots", label: "请求快照", children: run.metrics?.requestSnapshots ?? 0 },
            { key: "tools", label: "工具成功／失败", children: `${run.metrics?.toolResults ?? 0}／${run.metrics?.toolFailures ?? 0}` },
            { key: "approval", label: "审批请求／决定", children: `${run.metrics?.approvalAsked ?? 0}／${run.metrics?.approvalDecided ?? 0}` },
          ]} />
          <Button type="primary" disabled={artifactCount === 0} style={{ marginTop: 16 }} onClick={scrollToArtifacts}>查看关联 Artifact</Button>
          <Button
            style={{ margin: "16px 0 0 8px" }}
            onClick={() =>
              history.push(
                `/qa-ops?threadId=${encodeURIComponent(run.threadId)}${
                  run.sourceMessageId
                    ? `&messageId=${encodeURIComponent(run.sourceMessageId)}`
                    : ""
                }`,
              )
            }
          >
            查看原始会话
          </Button>
          {artifactCount === 0 ? <div style={{ color: "#8c8c8c", marginTop: 8 }}>本次运行未生成文件或结构化交接物；请执行产研运工作流或 Agentic 产物任务后再查看。</div> : null}
        </Card>
      </div>

      <Card id="run-artifacts" title={`关联 Artifact（${artifactCount}）`} style={{ marginTop: 16 }}>
        {artifactCount === 0 ? (
          <Alert showIcon type="info" title="本次 Run 没有可审计产物" description="当前记录只包含运行开始与完成事件，没有生成文件、结构化交接物或 Redis Checkpoint。这是历史运行数据的真实状态，不是页面加载失败。" />
        ) : (
          <Collapse items={[
            ...generatedArtifacts.map((artifact) => ({
              key: `file-${artifact.id}`,
              label: `文件产物：${artifact.title}（${artifact.kind}／${artifact.status}）`,
              children: artifact.sourceText ? <pre style={{ whiteSpace: "pre-wrap", margin: 0 }}>{artifact.sourceText}</pre> : <Alert showIcon type="warning" title="文件内容不可预览" description={artifact.errorMessage || "该产物尚未生成完成或没有可预览的文本内容。"} />,
            })),
            ...structuredArtifacts.map((artifact) => ({
              key: `structured-${artifact.id}`,
              label: `结构化交接物：${artifact.type}（${artifact.producer}）`,
              children: <pre style={{ whiteSpace: "pre-wrap", margin: 0 }}>{formatJson(artifact.payload)}</pre>,
            })),
          ]} />
        )}
      </Card>
    </>
  );

  return <ModulePage activeKey="run-center" navItems={agentOpsNav} title="Agent 运营"><div className="agent-ops-page"><header><h2>Agent 运行详情</h2><p>回放一次请求从上下文装配、检索、工具调用到最终结果的完整审计链路。</p></header>{content}</div></ModulePage>;
}
