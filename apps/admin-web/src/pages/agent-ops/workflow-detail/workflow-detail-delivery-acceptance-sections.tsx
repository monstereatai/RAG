import { Alert, Button, Descriptions, Input, Tag } from 'antd';
import React from 'react';
import type { WorkflowDeliveryController } from './workflow-detail-delivery-controller';
import {
  deliveryFieldLabelStyle,
  deliverySectionStyle,
  formatDateTime,
  shortDigest,
} from './workflow-detail-delivery-display';
import { UrlValue } from './workflow-detail-delivery-release-sections';
import type {
  DeliveryAcceptanceItem,
  DeliveryMergeCheck,
  DeliveryRepairBatch,
  DeliveryView,
} from './workflow-detail-delivery-service';

const ACCEPTANCE_STATUS_LABELS: Record<string, string> = {
  pending: '待验收',
  in_progress: '部分通过',
  passed: '全部通过',
  rejected: '存在驳回',
  stale: '已过期',
};

const ACCEPTANCE_STATUS_COLORS: Record<string, string> = {
  pending: 'default',
  in_progress: 'blue',
  passed: 'green',
  rejected: 'red',
  stale: 'orange',
};

const ACCEPTANCE_ITEM_STATUS_LABELS: Record<string, string> = {
  pending: '待验收',
  passed: '通过',
  rejected: '驳回',
  needs_retest: '待重验',
};

const ACCEPTANCE_ITEM_STATUS_COLORS: Record<string, string> = {
  pending: 'default',
  passed: 'green',
  rejected: 'red',
  needs_retest: 'gold',
};

const REPAIR_KIND_LABELS: Record<string, string> = {
  review: '审核返工',
  ci: 'CI 修复',
  acceptance: '验收修复',
};

const REPAIR_STATUS_LABELS: Record<string, string> = {
  queued: '排队中',
  in_progress: '进行中',
  completed: '已完成',
  exhausted: '已用尽',
};

const PR_STATE_LABELS: Record<string, string> = {
  open: '开放中',
  closed: '已关闭',
  merged: '已合并',
};

const PR_STATE_COLORS: Record<string, string> = {
  open: 'blue',
  closed: 'default',
  merged: 'purple',
};

function AcceptanceItemRow({
  item,
  canDecide,
  controller,
}: {
  item: DeliveryAcceptanceItem;
  canDecide: boolean;
  controller: WorkflowDeliveryController;
}) {
  const [comment, setComment] = React.useState('');
  const busy =
    controller.actionBusy &&
    controller.busyAction === 'decideAcceptance' &&
    controller.busyTarget === item.acceptanceId;
  const evidenceIds = item.evidenceIds ?? [];

  const decide = async (decision: 'passed' | 'rejected') => {
    const ok = await controller.decideAcceptance(
      item.acceptanceId,
      decision,
      comment,
    );
    if (ok) setComment('');
  };

  return (
    <div
      data-testid={`acceptance-item-${item.acceptanceId}`}
      style={{ borderTop: '1px solid #eaecf0', padding: '8px 0' }}
    >
      <div>
        <strong>{item.acceptanceId}</strong>{' '}
        <Tag color={ACCEPTANCE_ITEM_STATUS_COLORS[item.status] ?? 'default'}>
          {ACCEPTANCE_ITEM_STATUS_LABELS[item.status] ?? item.status}
        </Tag>
        {item.decidedBy && (
          <span style={{ color: '#667085' }}>
            决策人 {item.decidedBy} · {formatDateTime(item.decidedAt)}
          </span>
        )}
      </div>
      <div style={{ color: '#667085', marginTop: 4 }}>
        证据：
        {evidenceIds.length > 0 ? evidenceIds.join('、') : '暂无可引用证据'}
      </div>
      {item.comment && (
        <div style={{ marginTop: 4 }}>验收意见：{item.comment}</div>
      )}
      {(item.candidateDigest || item.revision) && (
        <div style={{ color: '#667085', marginTop: 4 }}>
          {item.revision ? `候选版本 ${item.revision}` : ''}
          {item.candidateDigest
            ? ` · 候选 ${shortDigest(item.candidateDigest)}`
            : ''}
        </div>
      )}
      {canDecide && (
        <div style={{ marginTop: 6 }}>
          <Input.TextArea
            aria-label={`验收项 ${item.acceptanceId} 意见`}
            rows={2}
            maxLength={2000}
            value={comment}
            placeholder="可选：填写验收通过或驳回意见"
            disabled={controller.actionBusy}
            onChange={(event) => setComment(event.target.value)}
          />
          <div style={{ marginTop: 6 }}>
            <Button
              type="primary"
              size="small"
              aria-label={`通过验收项 ${item.acceptanceId}`}
              loading={busy}
              disabled={controller.actionBusy}
              onClick={() => void decide('passed')}
            >
              通过
            </Button>
            <Button
              danger
              size="small"
              aria-label={`驳回验收项 ${item.acceptanceId}`}
              loading={busy}
              disabled={controller.actionBusy}
              onClick={() => void decide('rejected')}
              style={{ marginLeft: 8 }}
            >
              驳回
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function WorkflowDeliveryAcceptanceSection({
  controller,
  delivery,
}: {
  controller: WorkflowDeliveryController;
  delivery: DeliveryView;
}) {
  const actions = delivery.allowedActions;
  const acceptance = delivery.businessAcceptance ?? null;
  const specAcceptanceIds = delivery.spec?.acceptanceIds ?? [];
  const items: DeliveryAcceptanceItem[] =
    (acceptance?.items?.length ?? 0) > 0
      ? (acceptance?.items ?? [])
      : specAcceptanceIds.map((acceptanceId) => ({
          acceptanceId,
          status: 'pending' as const,
          evidenceIds: [],
        }));
  const deployment = delivery.deployment ?? null;
  const locked = delivery.stale || Boolean(delivery.archivedAt);
  const deploymentReady = Boolean(
    delivery.candidate &&
      deployment &&
      deployment.candidateDigest === delivery.candidate.digest &&
      deployment.status === 'deployed' &&
      deployment.smoke?.status === 'passed',
  );
  const canDecide =
    Boolean(actions?.decideAcceptance) &&
    delivery.status === 'accepted' &&
    deploymentReady &&
    !locked;
  const canArchive =
    Boolean(actions?.archive) && delivery.status === 'accepted' && !locked;

  const archive = delivery.archive ?? null;
  const archivedAt = delivery.archivedAt ?? archive?.archivedAt ?? null;
  const archived = Boolean(archive || archivedAt);

  return (
    <section
      style={deliverySectionStyle}
      data-testid="delivery-acceptance-section"
    >
      <strong>业务验收与归档</strong>
      <p style={{ color: '#667085', margin: '6px 0 0' }}>
        人工代码审核通过（accepted）只代表代码审核结论，不等于业务验收通过；请逐项通过或驳回并记录身份、时间与证据，全部必验项通过后才能归档。
      </p>
      {acceptance && (
        <div style={{ marginTop: 8 }}>
          <Tag
            color={ACCEPTANCE_STATUS_COLORS[acceptance.status] ?? 'default'}
            data-testid="delivery-acceptance-status"
          >
            {ACCEPTANCE_STATUS_LABELS[acceptance.status] ?? acceptance.status}
          </Tag>
          {(acceptance.rejectedCount ?? 0) > 0 && (
            <Tag color="red">已驳回 {acceptance.rejectedCount} 次</Tag>
          )}
          <span style={{ color: '#667085' }}>
            更新时间 {formatDateTime(acceptance.updatedAt)}
          </span>
        </div>
      )}
      {items.length === 0 ? (
        <p style={{ color: '#667085', marginTop: 8 }}>尚未建立业务验收项。</p>
      ) : (
        <div style={{ marginTop: 8 }}>
          {items.map((item) => (
            <AcceptanceItemRow
              key={item.acceptanceId}
              item={item}
              canDecide={canDecide}
              controller={controller}
            />
          ))}
        </div>
      )}
      {!acceptance && items.length > 0 && (
        <p style={{ color: '#667085', marginTop: 6 }}>
          业务验收尚未开始；需当前候选完成测试部署且冒烟通过。
        </p>
      )}
      <div style={{ marginTop: 14 }} data-testid="delivery-archive-section">
        <strong>归档</strong>{' '}
        {archived ? (
          <Tag color="green" data-testid="delivery-archive-status">
            已归档
          </Tag>
        ) : (
          <Tag data-testid="delivery-archive-status">未归档</Tag>
        )}
        {archive ? (
          <Descriptions
            size="small"
            column={2}
            style={{ marginTop: 6 }}
            items={[
              {
                key: 'archiveId',
                label: '归档 ID',
                children: <code>{archive.archiveId}</code>,
              },
              {
                key: 'archivedAt',
                label: '归档时间',
                children: formatDateTime(archive.archivedAt),
              },
              {
                key: 'candidateDigest',
                label: '候选摘要',
                children: (
                  <code title={archive.candidateDigest}>
                    {shortDigest(archive.candidateDigest)}
                  </code>
                ),
              },
              {
                key: 'commit',
                label: 'Commit',
                children: archive.commit ? (
                  <code>{archive.commit}</code>
                ) : (
                  '未记录'
                ),
              },
              {
                key: 'reviewId',
                label: '代码审核记录',
                children: archive.reviewId,
              },
              {
                key: 'ciBatchId',
                label: 'CI 批次',
                children: archive.ciBatchId ?? '未记录',
              },
              {
                key: 'deploymentId',
                label: '部署 ID',
                children: archive.deploymentId ?? '未记录',
              },
              {
                key: 'acceptanceIds',
                label: '已验收项',
                children: (archive.acceptanceIds ?? []).join('、') || '无',
              },
              {
                key: 'digest',
                label: '归档摘要',
                children: <code>{archive.digest}</code>,
              },
            ]}
          />
        ) : archived ? (
          <p style={{ color: '#667085', marginTop: 6 }}>
            交付证据已归档（{formatDateTime(archivedAt)}）。
          </p>
        ) : (
          <>
            <p style={{ color: '#667085', marginTop: 6 }}>
              业务验收不等于人工代码审核；仅当全部必验项通过、独立 CI
              与测试部署冒烟通过后才可归档。归档不会合并或部署生产。
            </p>
            {canArchive ? (
              <Button
                type="primary"
                aria-label="归档交付证据"
                loading={
                  controller.actionBusy && controller.busyAction === 'archive'
                }
                disabled={controller.actionBusy}
                onClick={() => void controller.archiveDelivery()}
              >
                归档交付证据
              </Button>
            ) : (
              <span style={{ color: '#667085' }}>当前未满足归档条件。</span>
            )}
          </>
        )}
      </div>
    </section>
  );
}

export function WorkflowDeliveryPullRequestSection({
  controller,
  delivery,
}: {
  controller: WorkflowDeliveryController;
  delivery: DeliveryView;
}) {
  const actions = delivery.allowedActions;
  const pullRequest = delivery.pullRequest ?? null;
  const mergeCheck: DeliveryMergeCheck | null = delivery.mergeCheck ?? null;
  const locked = delivery.stale || Boolean(delivery.archivedAt);
  const [title, setTitle] = React.useState('');
  const [body, setBody] = React.useState('');

  const canCreate =
    Boolean(actions?.createPullRequest) &&
    delivery.status === 'accepted' &&
    !locked &&
    (!pullRequest || pullRequest.state === 'closed') &&
    !pullRequest?.merged;
  const canRefresh =
    Boolean(actions?.refreshPullRequest) &&
    !!pullRequest &&
    !pullRequest.merged &&
    !locked;

  const busy = (action: string) =>
    controller.actionBusy && controller.busyAction === action;

  const create = async () => {
    const ok = await controller.createPullRequest({
      ...(title.trim() ? { title: title.trim() } : {}),
      ...(body.trim() ? { body: body.trim() } : {}),
    });
    if (ok) {
      setTitle('');
      setBody('');
    }
  };

  return (
    <section
      style={deliverySectionStyle}
      data-testid="delivery-pull-request-section"
    >
      <strong>PR/MR 与合并前校验</strong>
      <p style={{ color: '#667085', margin: '6px 0 0' }}>
        PR/MR 需在代码仓库人工确认后合并；本页面只按授权创建
        PR/MR、刷新状态并展示只读合并校验，不提供自动合并或生产部署。
      </p>
      {pullRequest ? (
        <>
          <div style={{ marginTop: 8 }}>
            <Tag
              color={PR_STATE_COLORS[pullRequest.state] ?? 'default'}
              data-testid="delivery-pr-state"
            >
              {PR_STATE_LABELS[pullRequest.state] ?? pullRequest.state}
            </Tag>
            {pullRequest.conflict && <Tag color="red">存在合并冲突</Tag>}
            {pullRequest.merged && <Tag color="purple">已合并</Tag>}
            <UrlValue url={pullRequest.url} />
          </div>
          <Descriptions
            size="small"
            column={2}
            style={{ marginTop: 8 }}
            items={[
              {
                key: 'provider',
                label: '代码仓库',
                children: `${pullRequest.provider}${
                  pullRequest.repositoryFullName
                    ? ` · ${pullRequest.repositoryFullName}`
                    : pullRequest.repositoryId
                      ? ` · ${pullRequest.repositoryId}`
                      : ''
                }`,
              },
              {
                key: 'number',
                label: 'PR/MR 编号',
                children: `#${pullRequest.number}`,
              },
              {
                key: 'branches',
                label: '分支',
                children: `${pullRequest.baseBranch} ← ${pullRequest.headBranch}`,
              },
              {
                key: 'mergeable',
                label: '可合并性',
                children:
                  pullRequest.mergeable === true
                    ? '可合并'
                    : pullRequest.mergeable === false
                      ? '不可合并'
                      : '待检测',
              },
              {
                key: 'conflict',
                label: '合并冲突',
                children: pullRequest.conflict ? '存在冲突' : '无冲突',
              },
              {
                key: 'commit',
                label: 'Commit',
                children: pullRequest.commit ? (
                  <code>{pullRequest.commit}</code>
                ) : (
                  '未记录'
                ),
              },
              {
                key: 'headSha',
                label: 'PR Head SHA',
                children: pullRequest.headSha ? (
                  <code>{pullRequest.headSha}</code>
                ) : (
                  '未记录'
                ),
              },
              {
                key: 'createdBy',
                label: '创建人',
                children: pullRequest.createdBy ?? '未记录',
              },
              {
                key: 'createdAt',
                label: '创建时间',
                children: formatDateTime(pullRequest.createdAt),
              },
              {
                key: 'refreshedAt',
                label: '最近刷新',
                children: formatDateTime(pullRequest.refreshedAt),
              },
            ]}
          />
          {canRefresh && (
            <div style={{ marginTop: 8 }}>
              <Button
                aria-label="刷新 PR/MR 状态"
                loading={busy('refreshPullRequest')}
                disabled={controller.actionBusy}
                onClick={() => void controller.refreshPullRequest()}
              >
                刷新 PR/MR 状态
              </Button>
            </div>
          )}
        </>
      ) : (
        <p style={{ color: '#667085', marginTop: 8 }}>
          尚未创建 PR/MR。需人工代码审核通过、独立 CI 通过且候选具备 commit 与
          branch 后才能创建。
        </p>
      )}
      {canCreate && (
        <div
          data-testid="delivery-pr-create"
          style={{
            marginTop: 10,
            padding: 12,
            border: '1px dashed #d0d5dd',
            borderRadius: 8,
            background: '#fff',
          }}
        >
          <strong>创建 PR/MR（需显式确认）</strong>
          <p style={{ color: '#667085', margin: '6px 0' }}>
            点击即确认按授权在代码仓库创建 PR/MR；不会自动合并。
          </p>
          <span style={deliveryFieldLabelStyle}>标题（可选）</span>
          <Input
            aria-label="PR/MR 标题"
            value={title}
            placeholder="留空使用后端默认标题"
            disabled={controller.actionBusy}
            onChange={(event) => setTitle(event.target.value)}
          />
          <div style={{ marginTop: 8 }}>
            <span style={deliveryFieldLabelStyle}>描述（可选）</span>
            <Input.TextArea
              aria-label="PR/MR 描述"
              rows={2}
              maxLength={4000}
              value={body}
              placeholder="留空使用后端默认描述"
              disabled={controller.actionBusy}
              onChange={(event) => setBody(event.target.value)}
            />
          </div>
          <Button
            type="primary"
            aria-label="创建 PR/MR"
            loading={busy('createPullRequest')}
            disabled={controller.actionBusy}
            onClick={() => void create()}
            style={{ marginTop: 8 }}
          >
            创建 PR/MR
          </Button>
        </div>
      )}
      <div style={{ marginTop: 14 }} data-testid="delivery-merge-check">
        <strong>合并前校验（只读）</strong>{' '}
        <Button
          size="small"
          aria-label="刷新合并校验"
          loading={controller.mergeCheckBusy}
          disabled={controller.mergeCheckBusy || controller.actionBusy}
          onClick={() => void controller.refreshMergeCheck()}
        >
          刷新合并校验
        </Button>
        {controller.mergeCheckError && (
          <Alert
            type="error"
            showIcon
            title="合并前校验刷新失败"
            description={controller.mergeCheckError}
            style={{ marginTop: 8 }}
          />
        )}
        {mergeCheck ? (
          <>
            <div style={{ marginTop: 8 }}>
              <Tag
                color={mergeCheck.ready ? 'green' : 'gold'}
                data-testid="delivery-merge-check-ready"
              >
                {mergeCheck.ready ? '满足合并前置条件' : '存在阻塞项'}
              </Tag>
              <span style={{ color: '#667085' }}>
                Candidate {shortDigest(mergeCheck.candidateDigest)}
                {mergeCheck.commit ? ` · Commit ${mergeCheck.commit}` : ''}
              </span>
            </div>
            {mergeCheck.blockers.length > 0 ? (
              <ul
                style={{ margin: '6px 0 0', paddingLeft: 20 }}
                data-testid="merge-check-blockers"
              >
                {mergeCheck.blockers.map((blocker) => (
                  <li key={blocker} style={{ color: '#b42318' }}>
                    {blocker}
                  </li>
                ))}
              </ul>
            ) : (
              <p style={{ color: '#667085', marginTop: 6 }}>
                没有阻塞项；仍需人工在代码仓库完成合并，本页面不会自动合并。
              </p>
            )}
            {mergeCheck.pullRequestUrl && (
              <div style={{ marginTop: 6 }}>
                PR/MR 链接：
                <UrlValue url={mergeCheck.pullRequestUrl} />
              </div>
            )}
          </>
        ) : (
          <p style={{ color: '#667085', marginTop: 8 }}>
            暂无合并前校验结果，可点击“刷新合并校验”读取。
          </p>
        )}
      </div>
    </section>
  );
}

export function WorkflowDeliveryRepairBatches({
  repairBatches,
}: {
  repairBatches: DeliveryRepairBatch[];
}) {
  if (repairBatches.length === 0) return null;
  return (
    <details style={{ marginTop: 10 }} data-testid="delivery-repair-batches">
      <summary>修复批次记录（{repairBatches.length}）</summary>
      {repairBatches.map((batch) => (
        <div
          key={batch.repairId}
          style={{ borderTop: '1px solid #eaecf0', padding: '8px 0' }}
        >
          <Tag color="orange">
            {REPAIR_KIND_LABELS[batch.kind] ?? batch.kind} ·{' '}
            {REPAIR_STATUS_LABELS[batch.status] ?? batch.status}
          </Tag>
          <span style={{ color: '#667085' }}>
            第 {batch.attempt} 次尝试 · {formatDateTime(batch.createdAt)}
          </span>
          <div style={{ marginTop: 4 }}>{batch.reason}</div>
          <div style={{ color: '#667085', marginTop: 4 }}>
            {batch.acceptanceIds?.length
              ? `关联验收 ${batch.acceptanceIds.join('、')} · `
              : ''}
            Repair {batch.repairId}
            {batch.candidateDigest
              ? ` · Candidate ${shortDigest(batch.candidateDigest)}`
              : ''}
          </div>
        </div>
      ))}
    </details>
  );
}
