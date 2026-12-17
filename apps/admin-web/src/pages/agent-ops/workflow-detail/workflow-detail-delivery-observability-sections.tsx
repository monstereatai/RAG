import { Alert, Button, Descriptions, Spin, Tag } from 'antd';
import React from 'react';
import type { WorkflowDeliveryController } from './workflow-detail-delivery-controller';
import {
  deliverySectionStyle,
  formatDateTime,
  shortDigest,
} from './workflow-detail-delivery-display';
import type {
  DeliveryObservabilityStatistics,
  DeliveryObservabilityTimelineEntry,
} from './workflow-detail-delivery-service';

export const OBSERVABILITY_TIMELINE_LIMIT = 20;

const TIMELINE_KIND_LABELS: Record<string, string> = {
  'run.started': '运行开始',
  'plan.decided': '计划决策',
  'task.created': '任务创建',
  'status.changed': '状态变化',
  'invocation.completed': '调用完成',
  'retry.scheduled': '重试',
  'evidence.linked': '证据关联',
  'conflict.detected': '冲突',
  'run.completed': '运行完成',
  'run.failed': '运行失败',
  'run.cancelled': '运行取消',
};

const TIMELINE_KIND_COLORS: Record<string, string> = {
  'run.started': 'blue',
  'plan.decided': 'purple',
  'task.created': 'cyan',
  'invocation.completed': 'blue',
  'retry.scheduled': 'gold',
  'evidence.linked': 'cyan',
  'conflict.detected': 'red',
  'run.completed': 'green',
  'run.failed': 'red',
  'run.cancelled': 'default',
};

/** Token/费用只在确实记录了调用事件时展示；否则显示 unavailable。 */
export function observabilityUsage(
  stats: DeliveryObservabilityStatistics | null | undefined,
) {
  if (
    !stats ||
    typeof stats.totalTokens !== 'number' ||
    typeof stats.costUsd !== 'number'
  ) {
    return { tokens: 'unavailable', cost: 'unavailable' };
  }
  const invocations =
    stats.invocationCount ??
    (stats.totalTokens > 0 || stats.costUsd > 0 ? 1 : 0);
  if (invocations <= 0) {
    return { tokens: 'unavailable', cost: 'unavailable' };
  }
  return {
    tokens: `${stats.totalTokens} tokens`,
    cost: `$${stats.costUsd.toFixed(4)}`,
  };
}

function numberOrUnavailable(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : 'unavailable';
}

function TimelineEntryRow({
  entry,
}: {
  entry: DeliveryObservabilityTimelineEntry;
}) {
  return (
    <div
      data-testid={`timeline-entry-${entry.sequence}`}
      style={{ borderTop: '1px solid #eaecf0', padding: '6px 0' }}
    >
      <Tag color={TIMELINE_KIND_COLORS[entry.kind] ?? 'default'}>
        {TIMELINE_KIND_LABELS[entry.kind] ?? entry.kind}
      </Tag>
      <span style={{ color: '#667085' }}>
        #{entry.sequence} · {formatDateTime(entry.occurredAt)}
      </span>
      <div style={{ marginTop: 2 }}>{entry.summary}</div>
      {(entry.taskId ||
        entry.candidateDigest ||
        entry.failureKind ||
        entry.evidenceCount) && (
        <div style={{ color: '#667085', marginTop: 2 }}>
          {entry.taskId ? `任务 ${shortDigest(entry.taskId)} · ` : ''}
          {entry.candidateDigest
            ? `候选 ${shortDigest(entry.candidateDigest)} · `
            : ''}
          {entry.failureKind ? `失败分类 ${entry.failureKind} · ` : ''}
          {entry.evidenceCount ? `证据 ${entry.evidenceCount} 条` : ''}
        </div>
      )}
    </div>
  );
}

export function WorkflowDeliveryObservabilitySection({
  controller,
}: {
  controller: WorkflowDeliveryController;
}) {
  const view = controller.observability;
  const loading = controller.observabilityLoading;
  const error = controller.observabilityError;
  const stats = view?.statistics ?? null;
  const timeline = view?.timeline ?? null;
  const replay = view?.replay ?? null;
  const alerts = replay?.alerts ?? view?.alerts ?? [];
  const entries = timeline?.entries ?? [];
  const shown = entries.slice(0, OBSERVABILITY_TIMELINE_LIMIT);
  const total = timeline?.total ?? entries.length;
  const readOnly = replay?.readOnly === true && replay?.writeOperations === 0;
  const usage = observabilityUsage(stats);
  const conflicts = stats?.conflicts ?? stats?.conflictCount;
  const planDigest = view?.planDigest ?? null;
  const workerOrderDigest = view?.workerOrderDigest ?? null;
  const evidenceSummary = view?.evidenceSummary ?? null;

  return (
    <section
      style={deliverySectionStyle}
      data-testid="delivery-observability-section"
    >
      <strong>只读 Trace / 回放与费用</strong>
      <p style={{ color: '#667085', margin: '6px 0 0' }}>
        只读取已记录的交付事件做回放投影，不会重新执行任何写操作。Token
        与费用来自已记录事件汇总，不代表真实模型用量或计费；无调用记录时显示
        unavailable。
      </p>
      <div style={{ marginTop: 8 }}>
        <Button
          aria-label="刷新只读 Trace"
          loading={loading}
          disabled={loading || controller.actionBusy}
          onClick={() => void controller.refreshObservability()}
        >
          刷新只读 Trace
        </Button>
      </div>
      {error && (
        <Alert
          type="error"
          showIcon
          title="只读 Trace / 回放加载失败"
          description={error}
          style={{ marginTop: 8 }}
        />
      )}
      {!view && loading && (
        <div style={{ marginTop: 12 }}>
          <Spin description="正在加载只读 Trace / 回放" />
        </div>
      )}
      {!view && !loading && !error && (
        <p style={{ color: '#667085', marginTop: 8 }}>
          尚未加载只读 Trace / 回放数据。
        </p>
      )}
      {!loading && error && (
        <p style={{ color: '#667085', marginTop: 8 }}>
          加载失败，未展示任何成功或统计结论；请点击“刷新只读 Trace”重试。
        </p>
      )}
      {view && !error && (
        <>
          <div style={{ marginTop: 8 }}>
            <Tag
              color={readOnly ? 'green' : 'red'}
              data-testid="observability-readonly-flag"
            >
              readOnly={String(replay?.readOnly)}
            </Tag>
            <Tag
              color={readOnly ? 'green' : 'red'}
              data-testid="observability-write-operations"
            >
              writeOperations=
              {numberOrUnavailable(replay?.writeOperations)}
            </Tag>
            <Tag
              color={readOnly ? 'green' : 'red'}
              data-testid="observability-readonly-summary"
            >
              {readOnly
                ? '只读回放，不重新执行写操作'
                : '回放标记异常，不能视为只读回放'}
            </Tag>
          </div>
          {!readOnly && (
            <Alert
              type="error"
              showIcon
              title="回放标记异常"
              description="readOnly 必须为 true 且 writeOperations 必须为 0；当前数据不能视为只读回放。"
              style={{ marginTop: 8 }}
            />
          )}
          <Descriptions
            size="small"
            column={2}
            style={{ marginTop: 8 }}
            items={[
              {
                key: 'eventCount',
                label: '事件数',
                children: (
                  <span data-testid="observability-event-count">
                    {numberOrUnavailable(stats?.eventCount)}
                  </span>
                ),
              },
              {
                key: 'invocationCount',
                label: '调用记录',
                children: numberOrUnavailable(stats?.invocationCount),
              },
              {
                key: 'totalTokens',
                label: '总 Token（事件汇总）',
                children: (
                  <span data-testid="observability-total-tokens">
                    {usage.tokens}
                  </span>
                ),
              },
              {
                key: 'costUsd',
                label: '费用（事件汇总）',
                children: (
                  <span data-testid="observability-cost">{usage.cost}</span>
                ),
              },
              {
                key: 'failureCount',
                label: '失败数',
                children: (
                  <span data-testid="observability-failure-count">
                    {numberOrUnavailable(stats?.failureCount)}
                  </span>
                ),
              },
              {
                key: 'conflicts',
                label: '冲突数',
                children: (
                  <span data-testid="observability-conflict-count">
                    {numberOrUnavailable(conflicts)}
                  </span>
                ),
              },
              {
                key: 'alerts',
                label: '告警数',
                children: (
                  <span data-testid="observability-alert-count">
                    {alerts.length}
                  </span>
                ),
              },
              {
                key: 'retryCount',
                label: '重试数',
                children: numberOrUnavailable(stats?.retryCount),
              },
              {
                key: 'evidenceCount',
                label: '证据数',
                children: numberOrUnavailable(stats?.evidenceCount),
              },
              {
                key: 'terminal',
                label: '终态',
                children: stats?.terminal ?? 'unavailable',
              },
            ]}
          />
          {alerts.length > 0 && (
            <div style={{ marginTop: 10 }} data-testid="observability-alerts">
              <strong>告警（{alerts.length}）</strong>
              {alerts.map((alert) => (
                <Alert
                  key={`${alert.code}-${alert.message}-${alert.value}`}
                  type={alert.severity === 'critical' ? 'error' : 'warning'}
                  showIcon
                  title={`${alert.code}：${alert.message}`}
                  description={`当前值 ${alert.value} · 阈值 ${alert.threshold}`}
                  style={{ marginTop: 6 }}
                />
              ))}
            </div>
          )}
          <div style={{ marginTop: 10 }} data-testid="observability-timeline">
            <strong>时间线（共 {total} 条）</strong>
            {entries.length === 0 ? (
              <p style={{ color: '#667085', marginTop: 6 }}>时间线暂无事件。</p>
            ) : (
              shown.map((entry) => (
                <TimelineEntryRow key={entry.eventId} entry={entry} />
              ))
            )}
            {total > shown.length && (
              <p
                style={{ color: '#667085', marginTop: 6 }}
                data-testid="observability-timeline-truncated"
              >
                仅展示前 {OBSERVABILITY_TIMELINE_LIMIT} 条，共 {total}{' '}
                条；完整事件见 trace 快照。
              </p>
            )}
          </div>
          <Descriptions
            size="small"
            column={1}
            style={{ marginTop: 10 }}
            items={[
              {
                key: 'traceDigest',
                label: 'Trace 摘要',
                children: replay?.traceDigest ? (
                  <code title={replay.traceDigest}>
                    {shortDigest(replay.traceDigest)}
                  </code>
                ) : (
                  'unavailable'
                ),
              },
              {
                key: 'replayDigest',
                label: '回放摘要',
                children: replay?.replayDigest ? (
                  <code title={replay.replayDigest}>
                    {shortDigest(replay.replayDigest)}
                  </code>
                ) : (
                  'unavailable'
                ),
              },
              {
                key: 'planDigest',
                label: 'Plan 摘要',
                children: planDigest ? (
                  <code title={planDigest}>{shortDigest(planDigest)}</code>
                ) : (
                  '未生成'
                ),
              },
              {
                key: 'workerOrderDigest',
                label: 'Worker 任务单摘要',
                children: workerOrderDigest ? (
                  <code title={workerOrderDigest}>
                    {shortDigest(workerOrderDigest)}
                  </code>
                ) : (
                  '未生成'
                ),
              },
              {
                key: 'evidenceSummary',
                label: '证据摘要',
                children: evidenceSummary ? (
                  <span style={{ color: '#475467' }}>
                    {evidenceSummary.candidateDigest
                      ? `候选 ${shortDigest(evidenceSummary.candidateDigest)} · `
                      : ''}
                    {evidenceSummary.commit
                      ? `Commit ${evidenceSummary.commit} · `
                      : ''}
                    {evidenceSummary.ciBatchId
                      ? `CI ${evidenceSummary.ciBatchId} · `
                      : ''}
                    {evidenceSummary.deploymentId
                      ? `部署 ${evidenceSummary.deploymentId} · `
                      : ''}
                    {evidenceSummary.reviewId
                      ? `审核 ${evidenceSummary.reviewId} · `
                      : ''}
                    {evidenceSummary.archivedAt
                      ? `归档 ${formatDateTime(evidenceSummary.archivedAt)}`
                      : ''}
                  </span>
                ) : (
                  '未记录'
                ),
              },
            ]}
          />
        </>
      )}
    </section>
  );
}
