import { Alert, Button } from 'antd';
import React from 'react';
import {
  formatDateTime,
  shortDigest,
} from './workflow-detail-delivery-display';
import type {
  DeliveryCandidate,
  DeliveryCandidateDiff,
  DeliverySpec,
} from './workflow-detail-delivery-service';
import { getProductionWorkflowDeliveryCandidateDiff } from './workflow-detail-delivery-service';
import { ROLE_LABELS } from './workflow-detail-shared';

export const roleLabel = (role: string) =>
  ROLE_LABELS[role as keyof typeof ROLE_LABELS] ?? role;

export function SpecHistoryDiff({
  current,
  previous,
  supersededAt,
}: {
  current: DeliverySpec;
  previous: DeliverySpec | null;
  supersededAt?: string;
}) {
  if (!previous) return null;
  const fields: Array<{ label: string; before: string; after: string }> = [
    {
      label: 'Base Commit',
      before: previous.baseCommit,
      after: current.baseCommit,
    },
    {
      label: '验收 ID',
      before: (previous.acceptanceIds ?? []).join('、') || '无',
      after: (current.acceptanceIds ?? []).join('、') || '无',
    },
    {
      label: '允许写入路径',
      before: (previous.writePaths ?? []).join('、') || '无',
      after: (current.writePaths ?? []).join('、') || '无',
    },
    {
      label: '必测项',
      before: (previous.requiredChecks ?? []).join('、') || '无',
      after: (current.requiredChecks ?? []).join('、') || '无',
    },
    {
      label: '参与岗位',
      before:
        (previous.responsibilities ?? []).map(roleLabel).join('、') || '无',
      after: (current.responsibilities ?? []).map(roleLabel).join('、') || '无',
    },
    {
      label: '执行岗位',
      before: roleLabel(
        previous.executorRole ?? previous.responsibilities?.[0] ?? 'frontend',
      ),
      after: roleLabel(
        current.executorRole ?? current.responsibilities?.[0] ?? 'frontend',
      ),
    },
    {
      label: 'Spec 摘要',
      before: shortDigest(previous.digest),
      after: shortDigest(current.digest),
    },
  ];
  const changed = fields.filter((field) => field.before !== field.after);
  return (
    <details style={{ marginTop: 8 }} data-testid="delivery-spec-history-diff">
      <summary>
        Spec 版本差异（上一版 v{previous.revision} → 当前 v{current.revision}
        {supersededAt ? `，上一版失效于 ${formatDateTime(supersededAt)}` : ''}）
      </summary>
      {changed.length === 0 ? (
        <p style={{ color: '#667085' }}>
          未检测到版本字段差异（摘要可能仅因来源快照不同而变化）。
        </p>
      ) : (
        <div style={{ marginTop: 6 }}>
          {changed.map((field) => (
            <div key={field.label} style={{ padding: '4px 0' }}>
              <strong>{field.label}</strong>：
              <span style={{ color: '#b54708' }}>{field.before}</span>
              {' → '}
              <span style={{ color: '#027a48' }}>{field.after}</span>
            </div>
          ))}
        </div>
      )}
    </details>
  );
}

export function CandidateDiffViewer({
  threadId,
  candidate,
}: {
  threadId: string;
  candidate: DeliveryCandidate;
}) {
  const [diff, setDiff] = React.useState<DeliveryCandidateDiff | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState('');
  if (!candidate.commit || !candidate.baseCommit) {
    return null;
  }
  const load = async () => {
    if (loading) return;
    setLoading(true);
    setError('');
    try {
      setDiff(await getProductionWorkflowDeliveryCandidateDiff(threadId));
    } catch (cause) {
      setDiff(null);
      setError(
        cause instanceof Error && cause.message
          ? cause.message
          : '读取候选代码 Diff 失败',
      );
    } finally {
      setLoading(false);
    }
  };
  return (
    <div style={{ marginTop: 8 }} data-testid="delivery-candidate-diff">
      <Button
        size="small"
        aria-label="查看候选代码 Diff"
        loading={loading}
        onClick={() => void load()}
      >
        查看候选代码 Diff
      </Button>
      {error && (
        <Alert
          type="error"
          showIcon
          style={{ marginTop: 6 }}
          message={`候选代码 Diff 读取失败：${error}`}
        />
      )}
      {diff && (
        <div style={{ marginTop: 6 }}>
          <div style={{ color: '#667085' }}>
            基线 {shortDigest(diff.baseCommit)} → 候选{' '}
            {shortDigest(diff.commit)}
            {diff.branch ? ` · ${diff.branch}` : ''}
            {diff.outputTruncated ? ' · 输出已截断' : ''}
          </div>
          <pre
            data-testid="delivery-candidate-diff-content"
            style={{
              maxHeight: 360,
              overflow: 'auto',
              background: '#0f172a',
              color: '#e2e8f0',
              padding: 10,
              borderRadius: 6,
              fontSize: 12,
            }}
          >
            {diff.diff}
          </pre>
        </div>
      )}
    </div>
  );
}
