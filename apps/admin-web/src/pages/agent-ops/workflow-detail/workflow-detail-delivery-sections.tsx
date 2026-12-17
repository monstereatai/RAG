import { ReloadOutlined } from '@ant-design/icons';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Input,
  Spin,
  Steps,
  Tag,
} from 'antd';
import React from 'react';
import type { ProductionWorkflow } from '../service';
import {
  WorkflowDeliveryAcceptanceSection,
  WorkflowDeliveryPullRequestSection,
  WorkflowDeliveryRepairBatches,
} from './workflow-detail-delivery-acceptance-sections';
import {
  useWorkflowDeliveryController,
  type WorkflowDeliveryController,
} from './workflow-detail-delivery-controller';
import {
  CandidateDiffViewer,
  roleLabel,
  SpecHistoryDiff,
} from './workflow-detail-delivery-diff-sections';
import {
  formatDateTime,
  deliverySectionStyle as sectionStyle,
  shortDigest,
} from './workflow-detail-delivery-display';
import { WorkflowDeliveryObservabilitySection } from './workflow-detail-delivery-observability-sections';
import { WorkflowDeliveryPlanSection } from './workflow-detail-delivery-plan-sections';
import {
  WorkflowDeliveryCiSection,
  WorkflowDeliveryDeploymentSection,
} from './workflow-detail-delivery-release-sections';
import type {
  DeliveryAllowedActions,
  DeliveryCandidate,
  DeliveryCheck,
  DeliveryCheckDecision,
  DeliveryReview,
  DeliverySource,
  DeliveryStage,
  DeliveryStatus,
  DeliveryView,
} from './workflow-detail-delivery-service';
import { DeliverySpecForm } from './workflow-detail-delivery-spec-form';

const DELIVERY_STATUS_LABELS: Record<DeliveryStatus, string> = {
  not_applicable: '不适用',
  not_started: '未开始',
  awaiting_spec: '待提交 Spec',
  spec_pending: 'Spec 待审批',
  spec_rejected: 'Spec 已驳回',
  spec_approved: 'Spec 已批准',
  coding: '隔离编码中',
  paused: '隔离编码已暂停',
  ci_pending: '独立 CI 运行中',
  awaiting_review: '待人工审核',
  rework_required: '待返工',
  blocked: '已阻塞',
  cancelled: '已取消',
  accepted: '人工代码审核通过',
  stale: '已过期',
};

const DELIVERY_STATUS_COLORS: Record<DeliveryStatus, string> = {
  not_applicable: 'default',
  not_started: 'default',
  awaiting_spec: 'gold',
  spec_pending: 'blue',
  spec_rejected: 'red',
  spec_approved: 'cyan',
  coding: 'blue',
  paused: 'orange',
  ci_pending: 'blue',
  awaiting_review: 'gold',
  rework_required: 'orange',
  blocked: 'red',
  cancelled: 'default',
  accepted: 'green',
  stale: 'orange',
};

const CHECK_STATUS_LABELS: Record<DeliveryCheck['status'], string> = {
  passed: '通过',
  failed: '失败',
  skipped: '跳过',
  infra_error: '环境异常',
};

const CHECK_STATUS_COLORS: Record<DeliveryCheck['status'], string> = {
  passed: 'green',
  failed: 'red',
  skipped: 'gold',
  infra_error: 'orange',
};

const CHECK_DECISION_LABELS: Record<
  Exclude<DeliveryCheckDecision, null>,
  string
> = {
  awaiting_review: '检查通过，等待人工审核',
  triage: '检查失败，需要修复',
  incomplete: '必测项不完整或存在跳过',
  recover_environment: '运行环境异常，请先恢复环境',
  blocked: '交付已阻塞',
};

const CHECK_DECISION_COLORS: Record<
  Exclude<DeliveryCheckDecision, null>,
  string
> = {
  awaiting_review: 'green',
  triage: 'red',
  incomplete: 'gold',
  recover_environment: 'orange',
  blocked: 'red',
};

const CANDIDATE_STATUS_LABELS: Record<DeliveryCandidate['status'], string> = {
  pending_review: '待人工审核',
  accepted: '已接受',
  rejected: '已驳回',
  superseded: '已被替代',
};

const CANDIDATE_STATUS_COLORS: Record<DeliveryCandidate['status'], string> = {
  pending_review: 'gold',
  accepted: 'green',
  rejected: 'red',
  superseded: 'default',
};

const STAGE_STATUS_LABELS: Record<DeliveryStage['status'], string> = {
  pending: '待开始',
  active: '进行中',
  done: '已完成',
  blocked: '已阻塞',
  not_available: '不可用',
};

const ALL_ACTIONS_OFF: DeliveryAllowedActions = {
  proposeSpec: false,
  approveSpec: false,
  startCoding: false,
  review: false,
  rework: false,
  cancel: false,
  deploy: false,
  rollbackDeployment: false,
  decideAcceptance: false,
  archive: false,
  createPullRequest: false,
  refreshPullRequest: false,
  pause: false,
  resume: false,
};

const formatSource = (source?: DeliverySource | null) => {
  if (!source) return '未记录';
  if (source.kind === 'artifact') return `产物（${source.artifactId}）`;
  return `代码仓库（${source.provider} · ${source.repositoryId}）`;
};

const stageStepStatus = (status: DeliveryStage['status']) => {
  if (status === 'done') return 'finish' as const;
  if (status === 'active') return 'process' as const;
  if (status === 'blocked') return 'error' as const;
  return 'wait' as const;
};

const statusTag = (status: DeliveryStatus) => (
  <Tag color={DELIVERY_STATUS_COLORS[status] ?? 'default'}>
    {DELIVERY_STATUS_LABELS[status] ?? status}
  </Tag>
);

function DeliverySpecSection({
  controller,
  delivery,
}: {
  controller: WorkflowDeliveryController;
  delivery: DeliveryView;
}) {
  const spec = delivery.spec;
  const actions = delivery.allowedActions ?? ALL_ACTIONS_OFF;
  const [specComment, setSpecComment] = React.useState('');
  const decide = async (decision: 'approved' | 'rejected') => {
    const ok = await controller.approveSpec(decision, specComment);
    if (ok) setSpecComment('');
  };
  return (
    <section style={sectionStyle}>
      <strong>Change Spec</strong>
      {spec ? (
        <>
          <Descriptions
            size="small"
            column={2}
            style={{ marginTop: 8 }}
            items={[
              { key: 'change', label: 'Change ID', children: spec.changeId },
              { key: 'revision', label: 'Spec 版本', children: spec.revision },
              {
                key: 'base',
                label: 'Base Commit',
                children: <code>{spec.baseCommit}</code>,
              },
              {
                key: 'source',
                label: '来源',
                children: formatSource(spec.source),
              },
              {
                key: 'responsibilities',
                label: '参与岗位',
                children:
                  (spec.responsibilities ?? []).map(roleLabel).join('、') ||
                  '无',
              },
              {
                key: 'executorRole',
                label: '执行岗位',
                children: spec.executorRole
                  ? roleLabel(spec.executorRole)
                  : roleLabel(spec.responsibilities?.[0] ?? 'frontend'),
              },
              {
                key: 'acceptance',
                label: '验收 ID',
                children: (spec.acceptanceIds ?? []).join('、') || '无',
              },
              {
                key: 'paths',
                label: '允许写入路径',
                children: (spec.writePaths ?? []).join('、') || '无',
              },
              {
                key: 'checks',
                label: '必测项',
                children: (spec.requiredChecks ?? []).join('、') || '无',
              },
              {
                key: 'digest',
                label: 'Spec 摘要',
                children: <code>{spec.digest}</code>,
              },
              {
                key: 'handoff',
                label: 'Handoff 摘要',
                children: <code>{spec.handoffDigest}</code>,
              },
            ]}
          />
          {(delivery.specHistory ?? []).length > 0 && (
            <SpecHistoryDiff
              current={spec}
              previous={(delivery.specHistory ?? []).at(-1)?.spec ?? null}
              supersededAt={(delivery.specHistory ?? []).at(-1)?.supersededAt}
            />
          )}
          {(spec.sources ?? []).length > 0 && (
            <details style={{ marginTop: 8 }}>
              <summary>Spec 来源记录（{spec.sources.length}）</summary>
              {(spec.sources ?? []).map((source) => (
                <div
                  key={[
                    source.role,
                    source.revision,
                    source.artifactId,
                    source.schemaDigest,
                    source.evidenceDigest,
                    source.promptVersion,
                  ].join('|')}
                  style={{
                    borderTop: '1px solid #eaecf0',
                    padding: '6px 0',
                    color: '#475467',
                  }}
                >
                  {roleLabel(source.role)} v{source.revision}
                  {source.artifactId ? ` · 产物 ${source.artifactId}` : ''}
                  {source.schemaDigest
                    ? ` · Schema ${shortDigest(source.schemaDigest)}`
                    : ''}
                  {source.evidenceDigest
                    ? ` · 证据 ${shortDigest(source.evidenceDigest)}`
                    : ''}
                </div>
              ))}
            </details>
          )}
        </>
      ) : (
        <p style={{ color: '#667085', marginTop: 8 }}>尚未提交 Change Spec。</p>
      )}
      {delivery.specApproval && (
        <div style={{ marginTop: 8 }}>
          <span style={{ color: '#667085' }}>Spec 审批：</span>
          <Tag
            color={
              delivery.specApproval.status === 'approved'
                ? 'green'
                : delivery.specApproval.status === 'rejected'
                  ? 'red'
                  : 'gold'
            }
          >
            {delivery.specApproval.status === 'approved'
              ? '已批准'
              : delivery.specApproval.status === 'rejected'
                ? '已驳回'
                : '待审批'}
          </Tag>
          {delivery.specApproval.comment && (
            <span>意见：{delivery.specApproval.comment}</span>
          )}
          {delivery.specApproval.decidedAt && (
            <span style={{ color: '#667085', marginLeft: 8 }}>
              {formatDateTime(delivery.specApproval.decidedAt)}
            </span>
          )}
        </div>
      )}
      {actions.approveSpec && (
        <div style={{ marginTop: 12 }}>
          <Input.TextArea
            aria-label="Spec 审批意见"
            rows={2}
            maxLength={2000}
            value={specComment}
            placeholder="可选：填写 Spec 审批意见"
            disabled={controller.actionBusy}
            onChange={(event) => setSpecComment(event.target.value)}
          />
          <Button
            type="primary"
            aria-label="批准 Spec"
            loading={controller.actionBusy}
            disabled={controller.actionBusy}
            onClick={() => void decide('approved')}
            style={{ marginTop: 8 }}
          >
            批准 Spec
          </Button>
          <Button
            danger
            aria-label="驳回 Spec"
            loading={controller.actionBusy}
            disabled={controller.actionBusy}
            onClick={() => void decide('rejected')}
            style={{ marginTop: 8, marginLeft: 8 }}
          >
            驳回 Spec
          </Button>
        </div>
      )}
      {actions.proposeSpec && <DeliverySpecForm controller={controller} />}
    </section>
  );
}

function CandidateSummary({
  candidate,
  label = '当前候选',
}: {
  candidate: DeliveryCandidate;
  label?: string;
}) {
  return (
    <div style={{ marginTop: 8 }}>
      <strong>{label}</strong>
      <Descriptions
        size="small"
        column={2}
        style={{ marginTop: 6 }}
        items={[
          { key: 'id', label: 'Candidate ID', children: candidate.candidateId },
          {
            key: 'status',
            label: '候选状态',
            children: (
              <Tag
                color={CANDIDATE_STATUS_COLORS[candidate.status] ?? 'default'}
              >
                {CANDIDATE_STATUS_LABELS[candidate.status] ?? candidate.status}
              </Tag>
            ),
          },
          {
            key: 'digest',
            label: 'Candidate 摘要',
            children: <code>{candidate.digest}</code>,
          },
          {
            key: 'specDigest',
            label: '绑定 Spec 摘要',
            children: <code>{candidate.specDigest}</code>,
          },
          {
            key: 'commit',
            label: 'Commit',
            children: candidate.commit ? (
              <code>{candidate.commit}</code>
            ) : (
              '未记录'
            ),
          },
          {
            key: 'branch',
            label: '候选分支',
            children: candidate.branch ? (
              <code>{candidate.branch}</code>
            ) : (
              '未记录'
            ),
          },
          ...(candidate.environment
            ? [
                {
                  key: 'environment',
                  label: '执行环境',
                  children: candidate.environment,
                },
              ]
            : []),
          ...(candidate.checkBatchId
            ? [
                {
                  key: 'checkBatchId',
                  label: '检查批次',
                  children: candidate.checkBatchId,
                },
              ]
            : []),
          { key: 'revision', label: '候选版本', children: candidate.revision },
          { key: 'attempt', label: '尝试次数', children: candidate.attempt },
          {
            key: 'createdAt',
            label: '生成时间',
            children: formatDateTime(candidate.createdAt),
          },
          {
            key: 'changedPaths',
            label: '改动路径',
            children:
              (candidate.changedPaths ?? []).length > 0
                ? (candidate.changedPaths ?? []).join('、')
                : '无',
          },
        ]}
      />
    </div>
  );
}

function DeliveryReviewContent({ review }: { review: DeliveryReview }) {
  return (
    <>
      <div>
        审阅人 {review.actorUserId} · {formatDateTime(review.reviewedAt)}
      </div>
      <div>意见：{review.comment}</div>
      <div style={{ color: '#667085' }}>
        Review {review.reviewId} · Candidate{' '}
        {shortDigest(review.candidateDigest)}
      </div>
    </>
  );
}

function DeliveryChecks({
  checks,
  checkDecision,
}: {
  checks: DeliveryCheck[];
  checkDecision: DeliveryCheckDecision;
}) {
  return (
    <>
      {checkDecision && (
        <Tag
          color={
            CHECK_DECISION_COLORS[checkDecision] ??
            (checkDecision === 'awaiting_review' ? 'green' : 'default')
          }
          style={{ marginTop: 8 }}
        >
          {CHECK_DECISION_LABELS[checkDecision] ?? checkDecision}
        </Tag>
      )}
      {checks.length === 0 ? (
        <p style={{ color: '#667085', marginTop: 8 }}>暂无本地检查报告。</p>
      ) : (
        checks.map((check) => (
          <div
            key={check.reportId}
            style={{ borderTop: '1px solid #eaecf0', padding: '8px 0' }}
          >
            <Tag color={CHECK_STATUS_COLORS[check.status] ?? 'default'}>
              {check.name}: {CHECK_STATUS_LABELS[check.status] ?? check.status}
            </Tag>
            <span style={{ color: '#667085' }}>
              {check.environment} · {formatDateTime(check.recordedAt)} ·
              Candidate {shortDigest(check.candidateDigest)}
            </span>
            <div style={{ color: '#667085', marginTop: 4 }}>
              Evidence {check.evidenceId} · Check batch {check.checkBatchId}
            </div>
            {check.output && (
              <details style={{ marginTop: 4 }}>
                <summary>查看输出</summary>
                <pre
                  style={{
                    maxHeight: 260,
                    overflow: 'auto',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                  }}
                >
                  {check.output}
                </pre>
              </details>
            )}
          </div>
        ))
      )}
    </>
  );
}

export function WorkflowDeliverySection({
  controller,
}: {
  controller: WorkflowDeliveryController;
}) {
  const { delivery, loading, loadError, actionBusy, actionError, pollError } =
    controller;
  const [reviewComment, setReviewComment] = React.useState('');
  const [reviewError, setReviewError] = React.useState('');
  const [reworkFeedback, setReworkFeedback] = React.useState('');

  React.useEffect(() => {
    setReviewComment('');
    setReviewError('');
    setReworkFeedback('');
  }, [delivery?.threadId]);

  const review = async (decision: 'approved' | 'rejected') => {
    const comment = reviewComment.trim();
    if (!comment) {
      setReviewError('请填写人工审核意见');
      return;
    }
    setReviewError('');
    const ok = await controller.reviewCandidate(decision, comment);
    if (ok) setReviewComment('');
  };

  const initialPending = controller.enabled && !delivery && !loadError;

  return (
    <Card
      title="数字工程师交付"
      style={{ marginTop: 16 }}
      extra={
        <Button
          icon={<ReloadOutlined />}
          aria-label="刷新交付状态"
          loading={loading}
          onClick={() => void controller.refreshDelivery()}
        >
          刷新
        </Button>
      }
    >
      <p>
        从已审批工作流生成 Change Spec，在隔离工作区编码并生成本地检查报告；独立
        CI 通过后由人工审核候选，再经测试部署冒烟、逐项业务验收与归档完成交付。
      </p>
      <Alert
        type="info"
        showIcon
        title="检查与审核边界"
        description="本地工作区检查不代表独立 CI；人工代码审核通过（accepted）仅代表代码审核，不代表业务验收、归档、合并或部署。"
      />
      {!delivery && (loading || initialPending) && (
        <div style={{ marginTop: 16 }}>
          <Spin description="正在加载数字工程师交付" />
        </div>
      )}
      {!delivery && loadError && (
        <>
          <Alert
            type="error"
            showIcon
            title="数字工程师交付加载失败"
            description={loadError}
            style={{ marginTop: 12 }}
          />
          <Button
            aria-label="重试加载"
            loading={loading}
            onClick={() => void controller.refreshDelivery()}
            style={{ marginTop: 8 }}
          >
            重试加载
          </Button>
        </>
      )}
      {delivery && loadError && (
        <Alert
          type="warning"
          showIcon
          title="交付状态刷新失败"
          description={loadError}
          style={{ marginTop: 12 }}
        />
      )}
      {delivery && (
        <>
          {delivery.stale && (
            <Alert
              type="warning"
              showIcon
              title="Change Spec 已过期"
              description="工作流的 handoff 或 revision 已变化，旧 Spec、候选和审批全部失效，请重新提交 Spec。"
              style={{ marginTop: 12 }}
            />
          )}
          {delivery.error && (
            <Alert
              type="error"
              showIcon
              title="交付错误"
              description={delivery.error}
              style={{ marginTop: 12 }}
            />
          )}
          {actionError && (
            <Alert
              type="error"
              showIcon
              title="操作未成功"
              description={actionError}
              style={{ marginTop: 12 }}
            />
          )}
          {pollError && (
            <Alert
              type="warning"
              showIcon
              title="交付状态刷新失败"
              description={pollError}
              style={{ marginTop: 12 }}
            />
          )}
          {delivery.status === 'accepted' && !delivery.archivedAt && (
            <Alert
              type="info"
              showIcon
              title="人工代码审核通过（accepted）"
              description="accepted 仅代表人工代码审核结论，不代表业务验收通过或已归档；请继续完成测试部署冒烟与逐项业务验收，满足条件后再归档。"
              style={{ marginTop: 12 }}
            />
          )}
          <Descriptions
            size="small"
            column={2}
            style={{ marginTop: 12 }}
            items={[
              {
                key: 'status',
                label: '交付状态',
                children: statusTag(delivery.status),
              },
              {
                key: 'attempt',
                label: '编码尝试',
                children: `${delivery.attempt?.current ?? 0}/${delivery.attempt?.max ?? 0}${delivery.attempt?.running ? ' · 运行中' : ''}`,
              },
              {
                key: 'thread',
                label: 'Thread ID',
                children: delivery.threadId,
              },
              {
                key: 'revision',
                label: '工作流版本',
                children: delivery.revisionNumber,
              },
              {
                key: 'handoff',
                label: 'Handoff 摘要',
                children: delivery.handoffDigest ? (
                  <code title={delivery.handoffDigest}>
                    {shortDigest(delivery.handoffDigest)}
                  </code>
                ) : (
                  '无'
                ),
              },
              {
                key: 'updatedAt',
                label: '更新时间',
                children: formatDateTime(delivery.updatedAt),
              },
              {
                key: 'archive',
                label: '归档状态',
                children: delivery.archivedAt
                  ? `已归档 · ${formatDateTime(delivery.archivedAt)}`
                  : '未归档',
              },
            ]}
          />
          {(delivery.stages?.length ?? 0) > 0 && (
            <Steps
              size="small"
              style={{ marginTop: 16 }}
              items={(delivery.stages ?? []).map((stage) => ({
                key: stage.key,
                title: stage.label,
                status: stageStepStatus(stage.status),
                content: STAGE_STATUS_LABELS[stage.status],
              }))}
            />
          )}
          <div
            style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}
          >
            {delivery.allowedActions?.startCoding && (
              <Button
                type="primary"
                aria-label="开始隔离编码"
                loading={actionBusy}
                disabled={actionBusy}
                onClick={() => void controller.startCoding()}
              >
                开始隔离编码
              </Button>
            )}
            {delivery.allowedActions?.pause && delivery.status === 'coding' && (
              <Button
                aria-label="暂停隔离编码"
                loading={actionBusy && controller.busyAction === 'pause'}
                disabled={actionBusy}
                onClick={() => void controller.pauseCoding()}
              >
                暂停隔离编码
              </Button>
            )}
            {delivery.allowedActions?.resume &&
              delivery.status === 'paused' && (
                <Button
                  type="primary"
                  aria-label="继续隔离编码"
                  loading={actionBusy && controller.busyAction === 'resume'}
                  disabled={actionBusy}
                  onClick={() => void controller.resumeCoding()}
                >
                  继续隔离编码
                </Button>
              )}
            {delivery.allowedActions?.retryCi && (
              <Button
                type="primary"
                aria-label="局部重试独立 CI"
                loading={actionBusy && controller.busyAction === 'retryCi'}
                disabled={actionBusy}
                onClick={() => void controller.retryCi()}
              >
                局部重试独立 CI
              </Button>
            )}
            {delivery.allowedActions?.cancel && (
              <Button
                danger
                aria-label="取消交付"
                loading={actionBusy}
                disabled={actionBusy}
                onClick={() => void controller.cancelDelivery()}
              >
                取消交付
              </Button>
            )}
          </div>
          <DeliverySpecSection controller={controller} delivery={delivery} />
          <section style={sectionStyle}>
            <strong>编码候选</strong>
            {delivery.candidate ? (
              <>
                <CandidateSummary candidate={delivery.candidate} />
                <CandidateDiffViewer
                  threadId={delivery.threadId}
                  candidate={delivery.candidate}
                />
              </>
            ) : (
              <p style={{ color: '#667085', marginTop: 8 }}>
                尚未生成编码候选。
              </p>
            )}
            {(delivery.candidates?.length ?? 0) > 1 && (
              <details style={{ marginTop: 10 }}>
                <summary>候选历史（{delivery.candidates.length}）</summary>
                {delivery.candidates.map((candidate) => (
                  <CandidateSummary
                    key={candidate.candidateId}
                    candidate={candidate}
                    label={`候选 ${candidate.candidateId}`}
                  />
                ))}
              </details>
            )}
          </section>
          <section style={sectionStyle}>
            <strong>本地检查（只读）</strong>
            <DeliveryChecks
              checks={delivery.checks ?? []}
              checkDecision={delivery.checkDecision ?? null}
            />
          </section>
          <WorkflowDeliveryCiSection delivery={delivery} />
          <section style={sectionStyle}>
            <strong>人工审核</strong>
            {delivery.review ? (
              <Alert
                type={
                  delivery.review.decision === 'approved' ? 'success' : 'error'
                }
                showIcon
                title={
                  delivery.review.decision === 'approved'
                    ? '人工代码审核通过'
                    : '人工审核驳回'
                }
                description={<DeliveryReviewContent review={delivery.review} />}
                style={{ marginTop: 8 }}
              />
            ) : (
              <p style={{ color: '#667085', marginTop: 8 }}>尚未人工审核。</p>
            )}
            {delivery.allowedActions?.review && (
              <div style={{ marginTop: 10 }}>
                <Input.TextArea
                  aria-label="人工审核意见"
                  rows={2}
                  maxLength={2000}
                  value={reviewComment}
                  placeholder="请填写审核意见（通过和驳回都需要）"
                  disabled={actionBusy}
                  onChange={(event) => {
                    setReviewComment(event.target.value);
                    if (reviewError) setReviewError('');
                  }}
                />
                {reviewError && (
                  <Alert
                    type="warning"
                    showIcon
                    title={reviewError}
                    style={{ marginTop: 8 }}
                  />
                )}
                <Button
                  type="primary"
                  aria-label="通过人工审核"
                  loading={actionBusy}
                  disabled={actionBusy}
                  onClick={() => void review('approved')}
                  style={{ marginTop: 8 }}
                >
                  通过人工审核
                </Button>
                <Button
                  danger
                  aria-label="驳回并要求返工"
                  loading={actionBusy}
                  disabled={actionBusy}
                  onClick={() => void review('rejected')}
                  style={{ marginTop: 8, marginLeft: 8 }}
                >
                  驳回并要求返工
                </Button>
              </div>
            )}
          </section>
          <WorkflowDeliveryDeploymentSection
            controller={controller}
            delivery={delivery}
          />
          <WorkflowDeliveryAcceptanceSection
            controller={controller}
            delivery={delivery}
          />
          <WorkflowDeliveryPullRequestSection
            controller={controller}
            delivery={delivery}
          />
          <WorkflowDeliveryPlanSection delivery={delivery} />
          <WorkflowDeliveryObservabilitySection controller={controller} />
          {(delivery.rework ||
            delivery.allowedActions?.rework ||
            (delivery.repairBatches?.length ?? 0) > 0) && (
            <section style={sectionStyle}>
              <strong>返工与修复批次</strong>
              {delivery.rework && (
                <Alert
                  type="warning"
                  showIcon
                  title={`第 ${delivery.rework.round}/${delivery.rework.maxRounds} 轮返工`}
                  description={delivery.rework.reason}
                  style={{ marginTop: 8 }}
                />
              )}
              {delivery.allowedActions?.rework && (
                <div style={{ marginTop: 10 }}>
                  <Input.TextArea
                    aria-label="返工补充说明"
                    rows={2}
                    maxLength={2000}
                    value={reworkFeedback}
                    placeholder="可选：填写本次返工想补充的反馈"
                    disabled={actionBusy}
                    onChange={(event) => setReworkFeedback(event.target.value)}
                  />
                  <Button
                    aria-label="发起返工"
                    loading={actionBusy}
                    disabled={actionBusy}
                    onClick={() =>
                      void controller.reworkCandidate(reworkFeedback)
                    }
                    style={{ marginTop: 8 }}
                  >
                    发起返工
                  </Button>
                </div>
              )}
              <WorkflowDeliveryRepairBatches
                repairBatches={delivery.repairBatches ?? []}
              />
            </section>
          )}
          {(delivery.events?.length ?? 0) > 0 && (
            <details style={{ marginTop: 12 }}>
              <summary>运行事件（{delivery.events.length}）</summary>
              {delivery.events.map((event) => (
                <div
                  key={`${event.sequence}-${event.type}`}
                  style={{ borderTop: '1px solid #eaecf0', padding: 8 }}
                >
                  <strong>{event.type}</strong>
                  <span style={{ marginLeft: 8, color: '#667085' }}>
                    {formatDateTime(event.createdAt)}
                  </span>
                  <pre
                    style={{
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                      margin: '4px 0 0',
                    }}
                  >
                    {JSON.stringify(event.payload, null, 2)}
                  </pre>
                </div>
              ))}
            </details>
          )}
        </>
      )}
    </Card>
  );
}

export function WorkflowDeliveryPanel({
  workflow,
}: {
  workflow: ProductionWorkflow;
}) {
  const controller = useWorkflowDeliveryController(workflow);
  if (!controller.enabled) return null;
  if (controller.delivery && !controller.delivery.applicable) return null;
  return <WorkflowDeliverySection controller={controller} />;
}
