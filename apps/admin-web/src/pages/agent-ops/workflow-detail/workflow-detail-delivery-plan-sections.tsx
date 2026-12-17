import { Alert, Descriptions, Tag } from 'antd';
import React from 'react';
import {
  deliverySectionStyle,
  formatDateTime,
  safeHttpUrl,
  shortDigest,
} from './workflow-detail-delivery-display';
import type {
  DeliveryFailureEvidenceRef,
  DeliveryFailureTriage,
  DeliveryPlanTask,
  DeliveryView,
  DeliveryWorkerOrder,
} from './workflow-detail-delivery-service';

const PLAN_STRATEGY_LABELS: Record<string, string> = {
  single_executor: '单执行者',
  split: '多 Worker 拆分',
  readonly: '只读分析（不启动编码 Worker）',
};

const PLAN_STRATEGY_COLORS: Record<string, string> = {
  single_executor: 'blue',
  split: 'purple',
  readonly: 'cyan',
};

const PLAN_RISK_LABELS: Record<string, string> = {
  low: '低',
  medium: '中',
  high: '高',
};

const PLAN_RISK_COLORS: Record<string, string> = {
  low: 'green',
  medium: 'gold',
  high: 'red',
};

const PLAN_ROLE_LABELS: Record<string, string> = {
  product: '产品',
  ui: 'UI',
  design: '设计',
  frontend: '前端',
  backend: '后端',
  qa: '测试',
};

const PLAN_TASK_KIND_LABELS: Record<string, string> = {
  analysis: '分析',
  design: '设计',
  implementation: '实现',
  verification: '验证',
};

const PLAN_REASON_LABELS: Record<string, string> = {
  readonly_analysis: '只读分析',
  small_change_default_single_executor: '小变更默认单执行者',
  fullstack: '跨前后端',
  cross_module: '跨模块',
  shared_contract: '共享契约',
  independent_acceptance: '独立验收条件',
  risk_high: '高风险',
  product_clarification: '产品澄清',
  ui_design: 'UI 设计',
  technical_design: '技术设计',
  test_authoring: '测试编写',
};

const DEFERRED_REASON_LABELS: Record<string, string> = {
  condition_false: '条件不成立',
  condition_unknown: '条件未知',
  upstream_skipped: '上游被跳过',
  upstream_blocked: '上游阻塞',
  unresolved_dependency: '依赖未解析',
};

const FAILURE_CATEGORY_LABELS: Record<string, string> = {
  frontend: '前端问题',
  backend: '后端问题',
  contract: '契约问题',
  test: '测试问题',
  environment: '环境问题',
  unknown: '未知分类',
};

const FAILURE_CONFIDENCE_LABELS: Record<string, string> = {
  high: '高',
  medium: '中',
  low: '低',
};

const REPAIR_STRATEGY_LABELS: Record<string, string> = {
  local_fix: '本地定向修复',
  full_ci_rework: '完整 CI 返工',
  recover_environment: '环境恢复',
  escalate_supervisor: '升级人工协调',
};

const roleLabel = (role?: string) =>
  role ? (PLAN_ROLE_LABELS[role] ?? role) : '未指定';

function taskLabel(taskId: string, keyByTaskId: Map<string, string>) {
  return keyByTaskId.get(taskId) ?? shortDigest(taskId);
}

function PlanTaskCard({
  task,
  keyByTaskId,
}: {
  task: DeliveryPlanTask;
  keyByTaskId: Map<string, string>;
}) {
  return (
    <div
      data-testid={`plan-task-${task.taskId}`}
      style={{ borderTop: '1px solid #eaecf0', padding: '8px 0' }}
    >
      <div>
        <strong>{task.key ?? shortDigest(task.taskId)}</strong>{' '}
        <Tag color="blue">{roleLabel(task.role)}</Tag>
        {task.kind && (
          <Tag>{PLAN_TASK_KIND_LABELS[task.kind] ?? task.kind}</Tag>
        )}
        <Tag color={task.readOnly ? 'cyan' : 'default'}>
          {task.readOnly ? '只读' : '可写'}
        </Tag>
        <code title={task.taskId}>{shortDigest(task.taskId)}</code>
      </div>
      <div style={{ color: '#667085', marginTop: 4 }}>
        依赖：
        {task.dependsOn?.length
          ? task.dependsOn.map((id) => taskLabel(id, keyByTaskId)).join('、')
          : '无'}
      </div>
      <div style={{ color: '#667085', marginTop: 4 }}>
        写入范围：
        {task.writePaths?.length
          ? task.writePaths.join('、')
          : task.readOnly
            ? '只读任务，不写入工作区'
            : '未声明'}
      </div>
      {task.acceptanceIds?.length ? (
        <div style={{ color: '#667085', marginTop: 4 }}>
          验收项：{task.acceptanceIds.join('、')}
        </div>
      ) : null}
      {task.toolPermissions?.length ? (
        <div style={{ color: '#667085', marginTop: 4 }}>
          工具权限：{task.toolPermissions.join('、')}
        </div>
      ) : null}
      {task.rationale && (
        <div style={{ marginTop: 4 }}>任务依据：{task.rationale}</div>
      )}
    </div>
  );
}

function EvidenceRefList({
  evidenceRefs,
}: {
  evidenceRefs: DeliveryFailureEvidenceRef[];
}) {
  if (evidenceRefs.length === 0) {
    return <span style={{ color: '#667085' }}>无证据引用</span>;
  }
  return (
    <>
      {evidenceRefs.map((ref) => {
        const url = safeHttpUrl(ref.logUrl);
        return (
          <div
            key={`${ref.evidenceId}-${ref.kind ?? 'evidence'}-${ref.checkName ?? ''}-${ref.source ?? ''}`}
            data-testid="failure-evidence"
            style={{ borderTop: '1px solid #eaecf0', padding: '4px 0' }}
          >
            <code>{ref.evidenceId}</code>
            <span style={{ color: '#667085' }}>
              {' '}
              · {ref.kind ?? '证据'}
              {ref.source ? ` · ${ref.source}` : ''}
              {ref.checkName ? ` · ${ref.checkName}` : ''}
              {ref.excerptDigest
                ? ` · 摘要 ${shortDigest(ref.excerptDigest)}`
                : ''}
            </span>
            {url && (
              <a
                href={url}
                target="_blank"
                rel="noreferrer"
                style={{ marginLeft: 8 }}
              >
                查看证据日志
              </a>
            )}
            {ref.excerpt && (
              <div style={{ color: '#475467', marginTop: 2 }}>
                摘录：{ref.excerpt}
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

function FailureTriageCard({
  triage,
  keyByTaskId,
}: {
  triage: DeliveryFailureTriage;
  keyByTaskId: Map<string, string>;
}) {
  const attribution = triage.attribution;
  const order = triage.order;
  const evidenceRefs = order.evidenceRefs ?? attribution.evidenceRefs ?? [];
  const rerun = order.rerun;
  return (
    <div
      data-testid="delivery-failure-triage"
      style={{ borderTop: '1px solid #eaecf0', padding: '8px 0' }}
    >
      <div>
        <Tag color="red">
          {FAILURE_CATEGORY_LABELS[attribution.category] ??
            attribution.category}
        </Tag>
        <Tag>
          置信度{' '}
          {FAILURE_CONFIDENCE_LABELS[attribution.confidence] ??
            attribution.confidence}
        </Tag>
        <Tag color={order.requiresFullCi ? 'orange' : 'blue'}>
          {order.requiresFullCi ? '需完整 CI 返工' : '定向局部修复'}
        </Tag>
        <Tag>{REPAIR_STRATEGY_LABELS[order.strategy] ?? order.strategy}</Tag>
        {attribution.evidenceConflict && <Tag color="red">证据冲突</Tag>}
      </div>
      <div style={{ marginTop: 4 }}>
        <strong>修复单：</strong>
        {order.summary}
      </div>
      <div style={{ color: '#667085', marginTop: 4 }}>
        受影响路径：
        {(attribution.affectedPaths ?? []).join('、') || '未映射'}
      </div>
      <div style={{ color: '#667085', marginTop: 4 }}>
        受影响验收：
        {(attribution.affectedAcceptanceIds ?? []).join('、') || '未映射'}
      </div>
      <div style={{ color: '#667085', marginTop: 4 }}>
        受影响任务：
        {(attribution.affectedTasks ?? []).length > 0
          ? (attribution.affectedTasks ?? [])
              .map((id) => taskLabel(id, keyByTaskId))
              .join('、')
          : '未映射'}
      </div>
      <div style={{ color: '#667085', marginTop: 4 }}>
        失败检查：
        {(attribution.failedChecks ?? []).join('、') || '未记录'}
      </div>
      {(order.reproductionSteps?.length ?? 0) > 0 && (
        <div style={{ marginTop: 4 }}>
          <strong>复现步骤</strong>
          <ol style={{ margin: '4px 0 0', paddingLeft: 20 }}>
            {(order.reproductionSteps ?? []).map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </div>
      )}
      {rerun && (
        <div style={{ color: '#667085', marginTop: 4 }}>
          重跑范围：任务{' '}
          {(rerun.taskIds ?? []).length > 0
            ? (rerun.taskIds ?? [])
                .map((id) => taskLabel(id, keyByTaskId))
                .join('、')
            : '无'}{' '}
          · 检查 {(rerun.checks ?? []).join('、') || '无'} · 未映射{' '}
          {rerun.unmapped ? '是' : '否'}
        </div>
      )}
      {attribution.conflicts && attribution.conflicts.length > 0 && (
        <div style={{ color: '#b42318', marginTop: 4 }}>
          证据冲突：{attribution.conflicts.join('；')}
        </div>
      )}
      <div style={{ marginTop: 4 }}>
        <strong>证据引用（{evidenceRefs.length}）</strong>
        <EvidenceRefList evidenceRefs={evidenceRefs} />
      </div>
      {triage.digest && (
        <div style={{ color: '#667085', marginTop: 4 }}>
          归因摘要{' '}
          <code title={triage.digest}>{shortDigest(triage.digest)}</code>
          {attribution.digest ? (
            <>
              {' '}
              · 归因{' '}
              <code title={attribution.digest}>
                {shortDigest(attribution.digest)}
              </code>
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}

function budgetText(workerOrder: DeliveryWorkerOrder) {
  const budget = workerOrder.budget;
  if (!budget) return '未记录';
  return `调用 ${budget.maxCalls ?? 'unavailable'} 次 · Token ${
    budget.maxTokens ?? 'unavailable'
  } · 时长 ${budget.maxDurationMs ?? 'unavailable'} ms · 费用上限 ${
    budget.maxCostUsd ?? 'unavailable'
  }`;
}

export function WorkflowDeliveryPlanSection({
  delivery,
}: {
  delivery: DeliveryView;
}) {
  const plan = delivery.plan ?? null;
  const schedule = delivery.planSchedule ?? null;
  const workerOrder = delivery.workerOrder ?? null;
  const failureTriages = delivery.failureTriages ?? [];
  const planningError = delivery.planningError?.trim() ?? '';
  const tasks = plan?.tasks ?? [];
  const waves = schedule?.waves ?? [];
  const skipped = schedule?.skipped ?? [];
  const blocked = schedule?.blocked ?? [];
  const keyByTaskId = new Map(
    tasks.map((task) => [task.taskId, task.key ?? task.taskId]),
  );

  return (
    <section style={deliverySectionStyle} data-testid="delivery-plan-section">
      <strong>动态计划与 Worker</strong>
      <p style={{ color: '#667085', margin: '6px 0 0' }}>
        展示 Planner 的策略与拆分依据、任务 DAG、执行波次、Worker
        任务单以及失败归因/修复单证据；均为只读记录。
      </p>
      {planningError && (
        <Alert
          type="warning"
          showIcon
          title="动态计划生成失败"
          description={planningError}
          style={{ marginTop: 8 }}
        />
      )}
      <div style={{ marginTop: 12 }} data-testid="delivery-plan">
        <strong>变更计划</strong>
        {!plan ? (
          <p style={{ color: '#667085', marginTop: 6 }}>
            {planningError
              ? '动态计划未生成，暂无任务 DAG。'
              : '尚未生成动态计划（旧记录未提供 plan）。'}
          </p>
        ) : (
          <>
            <div style={{ marginTop: 6 }}>
              <Tag
                color={
                  PLAN_STRATEGY_COLORS[plan.rationale?.strategy ?? ''] ??
                  'default'
                }
                data-testid="plan-strategy"
              >
                {PLAN_STRATEGY_LABELS[plan.rationale?.strategy ?? ''] ??
                  plan.rationale?.strategy ??
                  '未知策略'}
              </Tag>
              <Tag data-testid="plan-version">版本 v{plan.version}</Tag>
              <Tag color={PLAN_RISK_COLORS[plan.risk] ?? 'default'}>
                风险 {PLAN_RISK_LABELS[plan.risk] ?? plan.risk}
              </Tag>
              <span style={{ color: '#667085' }}>{tasks.length} 个任务</span>
            </div>
            {plan.rationale?.summary && (
              <p
                style={{ margin: '6px 0 0' }}
                data-testid="plan-rationale-summary"
              >
                {plan.rationale.summary}
              </p>
            )}
            {(plan.rationale?.justifications?.length ?? 0) > 0 && (
              <ul
                style={{ margin: '6px 0 0', paddingLeft: 20 }}
                data-testid="plan-justifications"
              >
                {(plan.rationale?.justifications ?? []).map((item) => (
                  <li key={`${item.reason}-${item.evidence}`}>
                    <strong>
                      {PLAN_REASON_LABELS[item.reason] ?? item.reason}
                    </strong>
                    ：{item.evidence}
                  </li>
                ))}
              </ul>
            )}
            <Descriptions
              size="small"
              column={1}
              style={{ marginTop: 8 }}
              items={[
                {
                  key: 'planDigest',
                  label: 'Plan 摘要',
                  children: (
                    <code style={{ wordBreak: 'break-all' }}>
                      {plan.planDigest}
                    </code>
                  ),
                },
                {
                  key: 'requirementDigest',
                  label: '需求摘要',
                  children: plan.requirementDigest ? (
                    <code title={plan.requirementDigest}>
                      {shortDigest(plan.requirementDigest)}
                    </code>
                  ) : (
                    '未记录'
                  ),
                },
                {
                  key: 'allowedWritePaths',
                  label: '计划允许写入路径',
                  children:
                    (plan.allowedWritePaths ?? []).join('、') || '未记录',
                },
                {
                  key: 'acceptanceIds',
                  label: '计划验收项',
                  children: (plan.acceptanceIds ?? []).join('、') || '未记录',
                },
                ...(plan.replanReason
                  ? [
                      {
                        key: 'replanReason',
                        label: '重新规划原因',
                        children: plan.replanReason,
                      },
                    ]
                  : []),
              ]}
            />
            <div style={{ marginTop: 8 }} data-testid="plan-tasks">
              <strong>任务列表（{tasks.length}）</strong>
              {tasks.length === 0 ? (
                <p style={{ color: '#667085', marginTop: 6 }}>
                  计划中没有任务。
                </p>
              ) : (
                tasks.map((task) => (
                  <PlanTaskCard
                    key={task.taskId}
                    task={task}
                    keyByTaskId={keyByTaskId}
                  />
                ))
              )}
            </div>
          </>
        )}
      </div>
      <div style={{ marginTop: 12 }} data-testid="delivery-plan-schedule">
        <strong>执行波次</strong>
        {!schedule ? (
          <p style={{ color: '#667085', marginTop: 6 }}>
            尚未生成执行波次（旧记录未提供 planSchedule）。
          </p>
        ) : (
          <>
            <div style={{ marginTop: 6 }}>
              <Tag data-testid="schedule-wave-count">{waves.length} 个波次</Tag>
              <Tag>maxParallel {schedule.maxParallel ?? 'unavailable'}</Tag>
              <span style={{ color: '#667085' }}>
                波次摘要{' '}
                <code title={schedule.digest}>
                  {shortDigest(schedule.digest)}
                </code>
              </span>
            </div>
            {waves.length === 0 ? (
              <p style={{ color: '#667085', marginTop: 6 }}>
                当前没有待执行波次。
              </p>
            ) : (
              waves.map((wave) => (
                <div
                  key={wave.index}
                  data-testid={`plan-wave-${wave.index}`}
                  style={{
                    borderTop: '1px solid #eaecf0',
                    padding: '6px 0',
                  }}
                >
                  <strong>波次 {wave.index}</strong>{' '}
                  <Tag color={wave.parallel ? 'blue' : 'default'}>
                    {wave.parallel ? '可并行' : '串行'}
                  </Tag>
                  <span>
                    任务：
                    {(wave.taskIds ?? [])
                      .map((id) => taskLabel(id, keyByTaskId))
                      .join('、') || '无'}
                  </span>
                </div>
              ))
            )}
            {skipped.length > 0 && (
              <div style={{ color: '#b54708', marginTop: 4 }}>
                跳过：
                {skipped
                  .map(
                    (item) =>
                      `${taskLabel(item.taskId, keyByTaskId)}（${
                        DEFERRED_REASON_LABELS[item.reason] ?? item.reason
                      }）`,
                  )
                  .join('；')}
              </div>
            )}
            {blocked.length > 0 && (
              <div style={{ color: '#b42318', marginTop: 4 }}>
                阻塞：
                {blocked
                  .map(
                    (item) =>
                      `${taskLabel(item.taskId, keyByTaskId)}（${
                        DEFERRED_REASON_LABELS[item.reason] ?? item.reason
                      }）`,
                  )
                  .join('；')}
              </div>
            )}
          </>
        )}
      </div>
      <div style={{ marginTop: 12 }} data-testid="delivery-worker-order">
        <strong>Worker 任务单</strong>
        {!workerOrder ? (
          <p style={{ color: '#667085', marginTop: 6 }}>
            尚未生成 Worker 任务单（旧记录未提供 workerOrder）。
          </p>
        ) : (
          <Descriptions
            size="small"
            column={1}
            style={{ marginTop: 6 }}
            items={[
              {
                key: 'orderId',
                label: 'Order ID',
                children: <code>{workerOrder.orderId}</code>,
              },
              {
                key: 'digest',
                label: 'Order 摘要',
                children: (
                  <code style={{ wordBreak: 'break-all' }}>
                    {workerOrder.digest}
                  </code>
                ),
              },
              {
                key: 'task',
                label: '绑定任务',
                children: `${taskLabel(
                  workerOrder.taskId,
                  keyByTaskId,
                )} · ${roleLabel(workerOrder.role)}`,
              },
              {
                key: 'runId',
                label: 'Run ID',
                children: workerOrder.runId,
              },
              {
                key: 'model',
                label: '模型',
                children: workerOrder.model ?? '未记录',
              },
              {
                key: 'specDigest',
                label: '绑定 Spec',
                children: workerOrder.specDigest ? (
                  <code title={workerOrder.specDigest}>
                    {shortDigest(workerOrder.specDigest)}
                  </code>
                ) : (
                  '未记录'
                ),
              },
              {
                key: 'baseCommit',
                label: 'Base Commit',
                children: workerOrder.baseCommit ? (
                  <code>{workerOrder.baseCommit}</code>
                ) : (
                  '未记录'
                ),
              },
              {
                key: 'allowedTools',
                label: '允许工具',
                children:
                  (workerOrder.allowedTools ?? []).join('、') || '未记录',
              },
              {
                key: 'requiredTools',
                label: '必需工具',
                children:
                  (workerOrder.requiredTools ?? []).join('、') || '未记录',
              },
              {
                key: 'acceptanceIds',
                label: '验收项',
                children:
                  (workerOrder.acceptanceIds ?? []).join('、') || '未记录',
              },
              {
                key: 'budget',
                label: '预算上限',
                children: budgetText(workerOrder),
              },
              {
                key: 'inputVersions',
                label: '输入版本',
                children:
                  (workerOrder.inputVersions ?? [])
                    .map((item) => `${item.kind}:${item.id}@${item.version}`)
                    .join('、') || '未记录',
              },
              {
                key: 'skillVersions',
                label: 'Skill 版本',
                children:
                  (workerOrder.skillVersions ?? [])
                    .map(
                      (item) =>
                        `${item.skillId ?? item.name ?? 'skill'}@${
                          item.version ?? 'unavailable'
                        }`,
                    )
                    .join('、') || '未记录',
              },
            ]}
          />
        )}
      </div>
      <div style={{ marginTop: 12 }} data-testid="delivery-failure-triages">
        <strong>失败归因与修复单（{failureTriages.length}）</strong>
        {failureTriages.length === 0 ? (
          <p style={{ color: '#667085', marginTop: 6 }}>暂无失败归因记录。</p>
        ) : (
          failureTriages.map((triage, index) => (
            <FailureTriageCard
              key={
                triage.digest ??
                `${triage.attribution?.category ?? 'triage'}-${index}`
              }
              triage={triage}
              keyByTaskId={keyByTaskId}
            />
          ))
        )}
      </div>
      <p style={{ color: '#667085', margin: '8px 0 0', fontSize: 12 }}>
        记录时间 {formatDateTime(delivery.updatedAt)}
      </p>
    </section>
  );
}
