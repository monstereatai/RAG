import { Alert, Button, Descriptions, Input, Tag } from 'antd';
import React from 'react';
import type { WorkflowDeliveryController } from './workflow-detail-delivery-controller';
import {
  deliveryFieldLabelStyle,
  deliverySectionStyle,
  formatDateTime,
  safeHttpUrl,
  shortDigest,
} from './workflow-detail-delivery-display';
import type {
  DeliveryCiState,
  DeliveryDeployment,
  DeliveryView,
} from './workflow-detail-delivery-service';

const CI_STATUS_LABELS: Record<DeliveryCiState['status'], string> = {
  pending: '待触发',
  running: '运行中',
  passed: '通过',
  failed: '失败',
  incomplete: '必测项不完整',
  infra_error: '环境异常',
  stale: '已过期',
  not_configured: '未接入（未配置）',
};

const CI_STATUS_COLORS: Record<DeliveryCiState['status'], string> = {
  pending: 'default',
  running: 'blue',
  passed: 'green',
  failed: 'red',
  incomplete: 'gold',
  infra_error: 'orange',
  stale: 'orange',
  not_configured: 'default',
};

const CI_REPORT_STATUS_LABELS: Record<string, string> = {
  passed: '通过',
  failed: '失败',
  skipped: '跳过',
  infra_error: '环境异常',
};

const CI_REPORT_STATUS_COLORS: Record<string, string> = {
  passed: 'green',
  failed: 'red',
  skipped: 'gold',
  infra_error: 'orange',
};

const CI_FAILURE_KIND_LABELS: Record<string, string> = {
  code: '代码问题',
  test: '测试问题',
  contract: '契约问题',
  environment: '环境问题',
  unknown: '未知分类',
};

const DEPLOYMENT_STATUS_LABELS: Record<string, string> = {
  pending: '待部署',
  deploying: '部署中',
  deployed: '已部署',
  failed: '部署失败',
  timed_out: '部署超时',
  rolled_back: '已回滚',
  stale: '已过期',
};

const DEPLOYMENT_STATUS_COLORS: Record<string, string> = {
  pending: 'default',
  deploying: 'blue',
  deployed: 'green',
  failed: 'red',
  timed_out: 'orange',
  rolled_back: 'default',
  stale: 'orange',
};

const SMOKE_STATUS_LABELS: Record<string, string> = {
  pending: '待执行',
  passed: '通过',
  failed: '失败',
  skipped: '跳过',
};

const SMOKE_STATUS_COLORS: Record<string, string> = {
  pending: 'default',
  passed: 'green',
  failed: 'red',
  skipped: 'gold',
};

export function UrlValue({ url }: { url?: string | null }) {
  if (!url) return <span>未记录</span>;
  const safe = safeHttpUrl(url);
  if (!safe) return <code>{url}</code>;
  return (
    <a
      href={safe}
      target="_blank"
      rel="noreferrer"
      style={{ wordBreak: 'break-all' }}
    >
      {safe}
    </a>
  );
}

function externalLinks(urls: Array<[string, string | undefined | null]>) {
  return urls
    .map(([label, url]) => {
      const safe = safeHttpUrl(url);
      if (!safe) return null;
      return (
        <a
          key={label}
          href={safe}
          target="_blank"
          rel="noreferrer"
          style={{ marginLeft: 8 }}
        >
          {label}
        </a>
      );
    })
    .filter(Boolean);
}

export function WorkflowDeliveryCiSection({
  delivery,
}: {
  delivery: DeliveryView;
}) {
  const ci = delivery.ci ?? null;
  return (
    <section style={deliverySectionStyle} data-testid="delivery-ci-section">
      <strong>独立 CI（只读）</strong>
      <p style={{ color: '#667085', margin: '6px 0 0' }}>
        独立 CI
        绑定当前候选；未通过、必测项不完整或报告过期时，不能进入人工审核。
      </p>
      {!ci ? (
        <p style={{ color: '#667085', marginTop: 8 }}>
          尚未触发独立 CI，当前没有可信的独立 CI 报告。
        </p>
      ) : (
        <>
          <div style={{ marginTop: 8 }}>
            <Tag
              color={CI_STATUS_COLORS[ci.status] ?? 'default'}
              data-testid="delivery-ci-status"
            >
              {CI_STATUS_LABELS[ci.status] ?? ci.status}
            </Tag>
            <span style={{ color: '#667085' }}>
              {ci.provider} · Batch {ci.batchId} · {ci.environment}
            </span>
          </div>
          <Descriptions
            size="small"
            column={2}
            style={{ marginTop: 8 }}
            items={[
              {
                key: 'candidate',
                label: '绑定候选',
                children: (
                  <code title={ci.candidateDigest}>
                    {shortDigest(ci.candidateDigest)}
                  </code>
                ),
              },
              {
                key: 'commit',
                label: 'Commit',
                children: ci.commit ? <code>{ci.commit}</code> : '未记录',
              },
              {
                key: 'requiredChecks',
                label: '必测项',
                children: (ci.requiredChecks ?? []).join('、') || '无',
              },
              {
                key: 'externalRunId',
                label: '外部运行 ID',
                children: ci.externalRunId ?? '未记录',
              },
              {
                key: 'externalUrl',
                label: 'CI 运行链接',
                children: <UrlValue url={ci.externalUrl} />,
              },
              {
                key: 'failureKind',
                label: '失败分类',
                children: ci.failureKind
                  ? (CI_FAILURE_KIND_LABELS[ci.failureKind] ?? ci.failureKind)
                  : '无',
              },
              {
                key: 'startedAt',
                label: '开始时间',
                children: formatDateTime(ci.startedAt),
              },
              {
                key: 'completedAt',
                label: '完成时间',
                children: formatDateTime(ci.completedAt),
              },
            ]}
          />
          {ci.message && (
            <Alert
              type={ci.status === 'passed' ? 'info' : 'warning'}
              showIcon
              title="CI 说明"
              description={ci.message}
              style={{ marginTop: 8 }}
            />
          )}
          {(ci.reports?.length ?? 0) === 0 ? (
            <p style={{ color: '#667085', marginTop: 8 }}>
              独立 CI 报告尚未回传。
            </p>
          ) : (
            <div style={{ marginTop: 8 }} data-testid="delivery-ci-reports">
              <strong>CI 报告（{ci.reports.length}）</strong>
              {ci.reports.map((report) => (
                <div
                  key={`${report.name}-${report.evidenceId}`}
                  data-testid={`ci-report-${report.name}`}
                  style={{ borderTop: '1px solid #eaecf0', padding: '8px 0' }}
                >
                  <Tag
                    color={CI_REPORT_STATUS_COLORS[report.status] ?? 'default'}
                  >
                    CI {report.name}:{' '}
                    {CI_REPORT_STATUS_LABELS[report.status] ?? report.status}
                  </Tag>
                  <span style={{ color: '#667085' }}>
                    Evidence {report.evidenceId}
                    {report.recordedAt
                      ? ` · ${formatDateTime(report.recordedAt)}`
                      : ''}
                    {report.acceptanceIds?.length
                      ? ` · 验收 ${report.acceptanceIds.join('、')}`
                      : ''}
                  </span>
                  {externalLinks([
                    ['CI 日志', report.logUrl],
                    ['截图', report.screenshotUrl],
                  ])}
                  {report.output && (
                    <details style={{ marginTop: 4 }}>
                      <summary>查看 CI 输出</summary>
                      <pre
                        style={{
                          maxHeight: 260,
                          overflow: 'auto',
                          whiteSpace: 'pre-wrap',
                          wordBreak: 'break-word',
                        }}
                      >
                        {report.output}
                      </pre>
                    </details>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function DeploymentSummary({ deployment }: { deployment: DeliveryDeployment }) {
  const smoke = deployment.smoke ?? { status: 'pending', checks: [] };
  const logs = deployment.logs ?? [];
  return (
    <>
      <Descriptions
        size="small"
        column={2}
        style={{ marginTop: 8 }}
        items={[
          {
            key: 'deploymentId',
            label: '部署 ID',
            children: <code>{deployment.deploymentId}</code>,
          },
          {
            key: 'provider',
            label: '部署 Provider',
            children: deployment.provider,
          },
          {
            key: 'environment',
            label: '环境',
            children: deployment.environment,
          },
          {
            key: 'candidateDigest',
            label: '候选摘要',
            children: (
              <code title={deployment.candidateDigest}>
                {shortDigest(deployment.candidateDigest)}
              </code>
            ),
          },
          {
            key: 'commit',
            label: 'Commit',
            children: deployment.commit ? (
              <code>{deployment.commit}</code>
            ) : (
              '未记录'
            ),
          },
          {
            key: 'externalId',
            label: '外部部署 ID',
            children: deployment.externalId ?? '未记录',
          },
          {
            key: 'url',
            label: '访问地址',
            children: <UrlValue url={deployment.url} />,
          },
          {
            key: 'logUrl',
            label: '部署日志链接',
            children: <UrlValue url={deployment.logUrl} />,
          },
          {
            key: 'startedAt',
            label: '开始时间',
            children: formatDateTime(deployment.startedAt),
          },
          {
            key: 'completedAt',
            label: '完成时间',
            children: formatDateTime(deployment.completedAt),
          },
        ]}
      />
      {deployment.error && (
        <Alert
          type="error"
          showIcon
          title="测试部署失败原因"
          description={deployment.error}
          style={{ marginTop: 8 }}
        />
      )}
      {deployment.rolledBackAt && (
        <Alert
          type="warning"
          showIcon
          title="测试部署已回滚"
          description={`${formatDateTime(deployment.rolledBackAt)} · 操作人 ${deployment.rollbackActorUserId ?? '未记录'}${
            deployment.rollbackReason
              ? ` · 原因：${deployment.rollbackReason}`
              : ''
          }`}
          style={{ marginTop: 8 }}
        />
      )}
      <div style={{ marginTop: 8 }} data-testid="delivery-deployment-smoke">
        <strong>冒烟检查</strong>{' '}
        <Tag
          color={SMOKE_STATUS_COLORS[smoke.status] ?? 'default'}
          data-testid="delivery-smoke-status"
        >
          {SMOKE_STATUS_LABELS[smoke.status] ?? smoke.status}
        </Tag>
        {smoke.checkedAt && (
          <span style={{ color: '#667085' }}>
            {formatDateTime(smoke.checkedAt)}
          </span>
        )}
        <div style={{ color: '#667085', marginTop: 4 }}>
          冒烟地址：
          <UrlValue url={smoke.url} />
        </div>
        {(smoke.checks ?? []).length === 0 ? (
          <p style={{ color: '#667085', marginTop: 4 }}>尚无冒烟检查项。</p>
        ) : (
          (smoke.checks ?? []).map((check) => (
            <div
              key={check.name}
              data-testid={`smoke-check-${check.name}`}
              style={{ borderTop: '1px solid #eaecf0', padding: '6px 0' }}
            >
              <Tag color={check.status === 'passed' ? 'green' : 'red'}>
                {check.name}: {check.status === 'passed' ? '通过' : '失败'}
              </Tag>
              {check.output && (
                <span style={{ color: '#667085' }}>{check.output}</span>
              )}
            </div>
          ))
        )}
      </div>
      {logs.length > 0 && (
        <details
          style={{ marginTop: 8 }}
          data-testid="delivery-deployment-logs"
        >
          <summary>部署日志（{logs.length}）</summary>
          <pre
            style={{
              maxHeight: 260,
              overflow: 'auto',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
            }}
          >
            {logs.join('\n')}
          </pre>
        </details>
      )}
    </>
  );
}

export function WorkflowDeliveryDeploymentSection({
  controller,
  delivery,
}: {
  controller: WorkflowDeliveryController;
  delivery: DeliveryView;
}) {
  const actions = delivery.allowedActions;
  const deployment = delivery.deployment ?? null;
  const deployments = delivery.deployments ?? [];
  const [environment, setEnvironment] = React.useState('');
  const [rollbackReason, setRollbackReason] = React.useState('');

  const locked = delivery.stale || Boolean(delivery.archivedAt);
  const canDeploy =
    Boolean(actions?.deploy) && delivery.status === 'accepted' && !locked;
  const canRollback =
    Boolean(actions?.rollbackDeployment) &&
    !!deployment &&
    ['deployed', 'failed'].includes(deployment.status) &&
    !locked;
  const canReconcile =
    !!deployment &&
    ['deploying', 'timed_out'].includes(deployment.status) &&
    !locked;

  const busy = (action: string) =>
    controller.actionBusy && controller.busyAction === action;

  const rollback = async () => {
    const ok = await controller.rollbackDeployment(rollbackReason);
    if (ok) setRollbackReason('');
  };

  return (
    <section
      style={deliverySectionStyle}
      data-testid="delivery-deployment-section"
    >
      <strong>测试部署与冒烟</strong>
      <p style={{ color: '#667085', margin: '6px 0 0' }}>
        仅人工代码审核通过且独立 CI
        通过的当前候选可部署到测试环境；冒烟通过是业务验收与归档的前提。本页面不提供生产部署。
      </p>
      {deployment ? (
        <>
          <div style={{ marginTop: 8 }}>
            <Tag
              color={DEPLOYMENT_STATUS_COLORS[deployment.status] ?? 'default'}
              data-testid="delivery-deployment-status"
            >
              {DEPLOYMENT_STATUS_LABELS[deployment.status] ?? deployment.status}
            </Tag>
            <span style={{ color: '#667085' }}>
              当前测试部署 · {deployment.environment}
            </span>
          </div>
          <DeploymentSummary deployment={deployment} />
        </>
      ) : (
        <p style={{ color: '#667085', marginTop: 8 }}>尚未发起测试部署。</p>
      )}
      {(deployments.length > 1 || (!deployment && deployments.length > 0)) && (
        <details
          style={{ marginTop: 10 }}
          data-testid="delivery-deployment-history"
        >
          <summary>部署历史（{deployments.length}）</summary>
          {deployments.map((item) => (
            <div
              key={item.deploymentId}
              style={{ borderTop: '1px solid #eaecf0', padding: '8px 0' }}
            >
              <Tag color={DEPLOYMENT_STATUS_COLORS[item.status] ?? 'default'}>
                {DEPLOYMENT_STATUS_LABELS[item.status] ?? item.status}
              </Tag>
              <code>{item.deploymentId}</code>
              <span style={{ color: '#667085' }}>
                {' '}
                · {item.environment} · 候选 {shortDigest(item.candidateDigest)}{' '}
                · {formatDateTime(item.startedAt)}
              </span>
              {item.error && (
                <div style={{ color: '#b42318', marginTop: 4 }}>
                  失败原因：{item.error}
                </div>
              )}
              {item.url && (
                <div style={{ marginTop: 4 }}>
                  访问地址：
                  <UrlValue url={item.url} />
                </div>
              )}
            </div>
          ))}
        </details>
      )}
      {(canDeploy || canRollback || canReconcile) && (
        <div style={{ marginTop: 12 }}>
          {canDeploy && (
            <div data-testid="delivery-deploy-controls">
              <span style={deliveryFieldLabelStyle}>测试环境（可选）</span>
              <Input
                aria-label="测试部署环境"
                value={environment}
                placeholder="留空使用默认测试环境"
                disabled={controller.actionBusy}
                onChange={(event) => setEnvironment(event.target.value)}
                style={{ maxWidth: 360 }}
              />
              <div style={{ marginTop: 8 }}>
                <Button
                  type="primary"
                  aria-label="部署到测试环境"
                  loading={busy('deploy')}
                  disabled={controller.actionBusy}
                  onClick={() => void controller.deploy(environment)}
                >
                  部署到测试环境
                </Button>
                <span style={{ color: '#667085', marginLeft: 8 }}>
                  重复点击不会重复部署；失败后重试沿用同一幂等请求。
                </span>
              </div>
            </div>
          )}
          {canReconcile && (
            <div style={{ marginTop: 8 }}>
              <Button
                aria-label="对账部署状态"
                loading={busy('reconcileDeployment')}
                disabled={controller.actionBusy}
                onClick={() => void controller.reconcileDeployment()}
              >
                对账部署状态
              </Button>
              <span style={{ color: '#667085', marginLeft: 8 }}>
                部署中或超时后先对账实际状态，再决定重试或回滚。
              </span>
            </div>
          )}
          {canRollback && (
            <div
              style={{ marginTop: 8 }}
              data-testid="delivery-rollback-controls"
            >
              <span style={deliveryFieldLabelStyle}>回滚原因（可选）</span>
              <Input
                aria-label="回滚原因"
                value={rollbackReason}
                placeholder="填写回滚原因，便于审计"
                disabled={controller.actionBusy}
                onChange={(event) => setRollbackReason(event.target.value)}
                style={{ maxWidth: 420 }}
              />
              <div style={{ marginTop: 8 }}>
                <Button
                  danger
                  aria-label="回滚测试部署"
                  loading={busy('rollbackDeployment')}
                  disabled={controller.actionBusy}
                  onClick={() => void rollback()}
                >
                  回滚测试部署
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
